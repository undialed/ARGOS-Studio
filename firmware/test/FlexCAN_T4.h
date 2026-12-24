#pragma once
#include <algorithm>
#include <cstdint>
#include <deque>
#include <string>
#include <cstring>
#include <cassert>
using std::max;
using std::min;
template <class T> T constrain(T x, T a, T b) { return std::clamp(x, a, b); }
#define PI 3.14159265358979323846
uint32_t clockMs;
uint32_t millis() { return clockMs; }
uint32_t micros() { return clockMs * 1000; }
struct USB {
  std::string rx, tx;
  int inject = 0;
  unsigned offset = 0, largestRead = 0;
  bool injected = false;
  int room = 6144;
  void begin(int) {}
  int availableForWrite() { return room; }
  size_t write(const uint8_t *s, size_t n) {
    assert(room >= int(n));
    tx.append((const char *)s, n);
    return n;
  }
  void send_now() {}
} Serial;
int usb_serial_read(void *p, uint32_t n) {
  // Model the two-packet interleaving from usbcase.c and usbbyte.c.
  // IRQ is masked on entry. Requeueing the first packet enables it
  // before the copy of the next packet in the same call.
  Serial.largestRead = max(Serial.largestRead, n);
  bool irq = false;
  unsigned copied = 0;
  auto appendStop = [] {
    Serial.rx += '!';
    Serial.injected = true;
  };
  while (copied < n && !Serial.rx.empty()) {
    unsigned available = min(512 - Serial.offset % 512, unsigned(Serial.rx.size()));
    unsigned take = min(available, n - copied);
    if (irq && Serial.inject && !Serial.injected)
      appendStop();
    memcpy(static_cast<char *>(p) + copied, Serial.rx.data(), take);
    Serial.rx.erase(0, take);
    copied += take;
    Serial.offset += take;
    if (take == available) {
      // The stale length retired the entire last packet, including
      // any byte appended by the ISR after the length snapshot.
      if (irq && available < 512)
        Serial.rx.clear();
      irq = true;
    }
  }
  if (Serial.inject && !Serial.injected && Serial.offset >= unsigned(Serial.inject))
    appendStop();
  return copied;
}
enum { CAN1, RX_SIZE_256, TX_SIZE_16, MB8, TX, FLEXCAN_MB_CODE_TX_INACTIVE };
int mailbox = FLEXCAN_MB_CODE_TX_INACTIVE;
#define FLEXCANb_MBn_CS(a, b) can1.status()
#define FLEXCAN_get_code(a) (a)
struct CAN_message_t {
  uint32_t id = 0;
  uint8_t len = 8, buf[8] = {};
  struct {
    bool extended = false, remote = false, overrun = false;
  } flags;
};
template <int, int, int> struct FlexCAN_T4 {
  std::deque<CAN_message_t> rx, tx;
  bool idled[3] = {};
  void begin() {}
  void setBaudRate(int) {}
  void setMB(int, int) {}
  int read(CAN_message_t &m) {
    if (rx.empty())
      return 0;
    m = rx.front();
    rx.pop_front();
    return 1;
  }
  CAN_message_t active;
  bool busy = false, blocked = false;
  unsigned latency = 0, began = 0;
  void (*receive)(const CAN_message_t &) = nullptr;
  int status() {
    if (mailbox < 0 || blocked || (busy && clockMs - began < latency))
      return -1;
    if (busy) {
      busy = false;
      tx.push_back(active);
      if ((active.id & 31) == 7)
        idled[active.id >> 5] = active.buf[0] == 1;
      if (receive)
        receive(active);
    }
    return FLEXCAN_MB_CODE_TX_INACTIVE;
  }
  int write(int, CAN_message_t m) {
    assert(!busy);
    active = m;
    began = clockMs;
    busy = true;
    if (!latency)
      status();
    return 1;
  }
};
