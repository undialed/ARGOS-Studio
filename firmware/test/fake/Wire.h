#pragma once
// A pretend BNO085 on a pretend bus, for imu_test.cpp.
#include <algorithm>
#include <cstdint>
#include <cstring>
#include <vector>
#define INPUT_PULLUP 2
#define OUTPUT 1
#define HIGH 1
#define LOW 0
#define word(...) makeWord(__VA_ARGS__) // Arduino's macro, so a clash shows up here
inline uint32_t clockMs = 0;
inline uint32_t millis() { return clockMs; }
struct Chip {
  bool on = false, gyro = false, turn = false, zeros = false, muteGyro = false, muteTurn = false;
  int refuse = 0, resets = 0; // refuse: that many writes fail
  uint32_t booted = 0, sent = 0;
  std::vector<uint8_t> packet; // with its header
  size_t at = 0;               // cargo already delivered
  void power(bool high) {
    if (high && !on) {
      booted = clockMs;
      resets++;
      gyro = turn = false;
      packet.assign(276, 0x77);
      packet[0] = 276 & 255; packet[1] = 276 >> 8; packet[2] = 0;
      at = 0;
    }
    on = high;
  }
  void step() {
    if (!on || !packet.empty() || clockMs - sent < 3 || clockMs - booted < 100)
      return;
    std::vector<uint8_t> p{0, 0, 3, 0, 0xFB, 0, 0, 0, 0};
    if (gyro && !muteGyro)
      p.insert(p.end(), {0x02, 0, 3, 0, 0, 2, 0, 0, 0, 0xFE}); // 1, 0, -1 rad/s
    if (turn && !muteTurn)
      p.insert(p.end(), {0x08, 0, 3, 0, 0, 0, 0, 0, 0, 0, 0, uint8_t(zeros ? 0 : 0x40)});
    if (p.size() == 9)
      return;
    p[0] = p.size();
    packet = p;
    at = 0;
    sent = clockMs;
  }
} chip;
inline void pinMode(int, int) {}
inline void digitalWrite(int, int v) { chip.power(v); }
inline int digitalRead(int) { return chip.packet.empty(); }
struct TwoWire {
  std::vector<uint8_t> out, in;
  int longest = 0, spent = 0; // bytes in one Bno::tick
  void begin() {}
  void setClock(uint32_t) {}
  void beginTransmission(uint8_t) { out.clear(); }
  void write(const uint8_t *p, size_t n) { out.assign(p, p + n); }
  int endTransmission() {
    spent += out.size();
    if (chip.refuse > 0) {
      chip.refuse--;
      return 4;
    }
    if (out.size() == 21 && out[2] == 2 && out[4] == 0xFD)
      (out[5] == 2 ? chip.gyro : chip.turn) = true;
    return 0;
  }
  int requestFrom(uint8_t, uint8_t n) {
    in.clear();
    spent += n;
    if (chip.packet.empty())
      return 0;
    auto &p = chip.packet;
    const size_t cargo = p.size() - 4 - chip.at;
    const uint16_t size = uint16_t(cargo + 4) | (chip.at ? 0x8000 : 0);
    in = {uint8_t(size & 255), uint8_t(size >> 8), p[2], 0};
    const size_t k = std::min(cargo, size_t(n) - 4);
    in.insert(in.end(), p.begin() + 4 + chip.at, p.begin() + 4 + chip.at + k);
    in.resize(n);
    if (n > 4) // reading only the header leaves the packet in place
      chip.at += k;
    if (chip.at >= p.size() - 4)
      p.clear();
    head = 0;
    return n;
  }
  size_t head = 0;
  int read() { return in[head++]; }
};
inline TwoWire Wire;
