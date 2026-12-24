#pragma once
#include <stdint.h>
#include <string.h>
#include <math.h>

inline bool finiteFloat(float f) {
  uint32_t bits;
  memcpy(&bits, &f, 4);
  return (bits & 0x7f800000u) != 0x7f800000u;
}

struct Link {
  bool seen = false;
  uint32_t last = 0;
  void beat(uint32_t now) {
    last = now;
    seen = true;
  }
  bool lost(uint32_t now) const { return !seen || now - last > 1000; }
};

struct Line {
  enum Result { More, Ready, Bad, Stop };
  char text[256];
  unsigned used = 0;
  bool bad = false, cr = false;
  Result push(char c) {
    if (c == '!' || c == '\n') {
      text[used] = 0;
      Result r = c == '!' ? Stop : bad ? Bad : used ? Ready : More;
      used = 0;
      cr = bad = false;
      return r;
    }
    if (cr)
      bad = true;
    if (c == '\r')
      cr = true;
    else if (c < ' ' || c > '~' || used == sizeof(text) - 1)
      bad = true;
    else if (!bad)
      text[used++] = c;
    return More;
  }
};

inline bool natural(const char *s, uint32_t &out) {
  if (!s || !*s)
    return false;
  uint32_t v = 0;
  for (; *s; s++) {
    unsigned digit = *s - '0';
    if (digit > 9 || v > (UINT32_MAX - digit) / 10)
      return false;
    v = v * 10 + digit;
  }
  out = v;
  return true;
}

// Decimal only. Accumulate a bounded number of digits, never silently parse a prefix.
inline bool decimal(const char *s, float &out) {
  if (!s)
    return false;
  bool neg = *s == '-';
  if (neg || *s == '+')
    s++;
  bool point = false;
  double v = 0, scale = 1;
  unsigned digits = 0;
  for (; *s; s++) {
    if (*s == '.' && !point) {
      point = true;
      continue;
    }
    if (*s < '0' || *s > '9' || ++digits > 12)
      return false;
    v = v * 10 + (*s - '0');
    if (point)
      scale *= 10;
  }
  out = (neg ? -v : v) / scale;
  return digits && finiteFloat(out);
}

struct Args {
  char buf[256];
  uint32_t seq = 0;
  const char *verb = nullptr, *field[24];
  int n = 0;
  bool parse(const char *s) {
    seq = 0;
    verb = nullptr;
    n = 0;
    if (strlen(s) >= sizeof(buf))
      return false;
    strcpy(buf, s);
    char *save = nullptr;
    if (!natural(strtok_r(buf, " ", &save), seq) || !seq)
      return false;
    verb = strtok_r(nullptr, " ", &save);
    if (!verb)
      return false;
    while (char *p = strtok_r(nullptr, " ", &save)) {
      if (n == 24)
        return false;
      field[n++] = p;
    }
    return true;
  }
  bool is(const char *v, int count) const { return n == count && !strcmp(verb, v); }
  bool real(int i, float &x) const { return i < n && decimal(field[i], x); }
  bool number(int i, uint32_t &x) const { return i < n && natural(field[i], x); }
};

inline uint32_t crcUpdate(uint32_t crc, const char *s) {
  for (; *s; s++) {
    crc ^= uint8_t(*s);
    for (int k = 0; k < 8; k++)
      crc = (crc >> 1) ^ ((crc & 1) ? 0xedb88320u : 0);
  }
  return crc;
}

struct Gain {
  float pos = 20, vel = .25f, integ = .5f;
  bool valid() const {
    return pos > 0 && pos <= 100 && vel > 0 && vel <= 1 && integ >= 0 && integ <= 10 * vel &&
           finiteFloat(pos) && finiteFloat(vel) && finiteFloat(integ);
  }
};
struct Window {
  float values[20] = {};
  uint32_t last = 0;
  unsigned count = 0;
  void add(float x) { values[count++ % 20] = x; }
  bool high(float threshold, bool spread) const {
    if (count < 20)
      return false;
    double sum = 0, sq = 0;
    for (float x : values) {
      sum += x;
      sq += double(x) * x;
    }
    return sq / 20 - (spread ? sum * sum / 400 : 0) > double(threshold) * threshold;
  }
};
