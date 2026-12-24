#pragma once
// BNO085 / BNO086 over I2C: only the two reports balance needs. Message layout from CEVA's sh2
// library (Apache-2.0). One packet per call, about 1 ms at 400 kHz once running.
// A stuck bus is different: the Teensy Wire library waits up to 50 ms before it gives up.
#include <stdint.h>
#include <string.h>

struct Reports {
  bool rotated = false, turned = false;
  float quat[4] = {}, gyro[3] = {}; // i j k real; rad/s
  uint8_t accuracy = 0;             // 0 unreliable to 3 high
  // Sensor reports from one packet on the input channel, header removed.
  void read(const uint8_t *p, int n) {
    auto i16 = [&](int i) { return int16_t(p[i] | p[i + 1] << 8); };
    while (n > 0) {
      int size;
      switch (p[0]) {
      case 0xFB: // time base
      case 0xFA:
        size = 5;
        break;
      case 0x02:
        size = 10;
        if (n >= size)
          for (int i = 0; i < 3; i++)
            gyro[i] = i16(4 + 2 * i) / 512.f;
        turned = turned || n >= size;
        break;
      case 0x08:
        size = 12;
        if (n >= size) {
          for (int i = 0; i < 4; i++)
            quat[i] = i16(4 + 2 * i) / 16384.f;
          accuracy = p[2] & 3;
          float n = 0;
          for (float x : quat)
            n += x * x;
          rotated = rotated || (n > .81f && n < 1.21f); // zeros while it is still starting
        }
        break;
      default:
        return; // unknown length: drop the rest of the packet
      }
      p += size;
      n -= size;
    }
  }
};

// Ask for a report every `us` microseconds (Set Feature, control channel 2).
inline void askFor(uint8_t report, uint32_t us, uint8_t sequence, uint8_t out[21]) {
  memset(out, 0, 21);
  out[0] = 21;
  out[2] = 2;
  out[3] = sequence;
  out[4] = 0xFD;
  out[5] = report;
  memcpy(out + 9, &us, 4);
}

#ifdef ARDUINO
#include <Wire.h>
struct Bno {
  uint8_t address;
  int interrupt, reset;
  Reports reports;
  uint32_t resets = 0, errors = 0;
  Bno(uint8_t a, int i, int r) : address(a), interrupt(i), reset(r) {}
  void begin() {
    pinMode(interrupt, INPUT_PULLUP);
    pinMode(reset, OUTPUT);
    Wire.begin();
    Wire.setClock(400000);
    restart();
  }
  void tick() {
    const uint32_t now = millis();
    if (stage == Low) {
      if (now - since >= 10) {
        digitalWrite(reset, HIGH);
        go(Boot);
      }
      return;
    }
    if (stage == Boot && now - since >= 300)
      go(AskGyro); // announcements have been read by now
    // Silent, half silent, or it reset itself and forgot what we asked for.
    if ((stage > Boot && stage < Run && now - since > 500) || (stage == Run && (now - gyroAt > 500 || now - quatAt > 500)))
      return restart();
    if (stage > Boot && stage < Run && now - tried >= 10) {
      tried = now;
      uint8_t m[21];
      askFor(stage == AskGyro ? 0x02 : 0x08, 2500, sequence++, m);
      Wire.beginTransmission(address);
      Wire.write(m, sizeof(m));
      if (Wire.endTransmission())
        errors++; // same request again next time
      else
        go(stage == AskGyro ? AskTurn : Run);
      return;
    }
    if (left > 0 || !digitalRead(interrupt))
      fetch();
  }

private:
  enum Stage { Low, Boot, AskGyro, AskTurn, Run } stage = Low;
  uint32_t since = 0, tried = 0, gyroAt = 0, quatAt = 0;
  uint8_t sequence = 0;
  int left = 0; // of a long packet, still to be read and thrown away
  void go(Stage s) {
    stage = s;
    since = gyroAt = quatAt = millis();
  }
  void restart() {
    digitalWrite(reset, LOW);
    resets++;
    left = 0;
    go(Low);
  }
  bool take(uint8_t *b, int n) {
    const int got = Wire.requestFrom(address, uint8_t(n));
    for (int i = 0; i < got; i++)
      b[i] = Wire.read();
    if (got < n)
      errors++;
    return got == n;
  }
  // At most 68 bytes a call, 1.6 ms. The header repeats on every transfer, so a packet over 64 bytes
  // comes in pieces. Only the start-up announcements are that long, and nothing here needs them.
  void fetch() {
    uint8_t b[64];
    if (left > 0) {
      const int n = left + 4 < int(sizeof(b)) ? left + 4 : int(sizeof(b));
      left = take(b, n) ? left - (n - 4) : 0;
      return;
    }
    if (!take(b, 4))
      return;
    const int size = (b[0] | b[1] << 8) & 0x7FFF;
    if (size <= 4 || size > 2048)
      return;
    const bool more = b[1] & 0x80;
    const int n = size < int(sizeof(b)) ? size : int(sizeof(b));
    if (!take(b, n))
      return;
    left = size - n;
    if (left || more || b[2] != 3)
      return;
    Reports got = reports;
    got.rotated = got.turned = false;
    got.read(b + 4, size - 4);
    if (got.turned)
      gyroAt = millis();
    if (got.rotated)
      quatAt = millis();
    got.turned |= reports.turned;
    got.rotated |= reports.rotated;
    reports = got;
  }
};
#endif
