#include "protocol.h"
#include "path.h"
#include <cassert>
#include <iostream>
#include <string>

int main() {
  Args a;
  assert(a.parse("123 GAIN 1 20 .25 0.5") && a.seq == 123 && a.is("GAIN", 4));
  float x;
  assert(a.real(2, x) && x == .25f);
  for (const char *s : {"nan", "-inf", "1e99", "2.3junk", "0x1", "--2", "."})
    assert(!decimal(s, x));
  for (auto s : {"-1 x", "0 x", "4294967296 x", "2", "1.0 GO", "2! GO"})
    assert(!a.parse(s));
  Line l;
  for (int i = 0; i < 400; i++)
    assert(l.push('a') == Line::More);
  assert(l.push('!') == Line::Stop);
  for (int i = 0; i < 400; i++)
    l.push('b');
  assert(l.push('\n') == Line::Bad);
  l.push('1');
  l.push(0);
  l.push('2');
  assert(l.push('\n') == Line::Bad);
  for (char c : std::string("4 x\r"))
    l.push(c);
  assert(l.push('\n') == Line::Ready && a.parse(l.text) && a.is("x", 0));
  assert((crcUpdate(~0u, "123456789") ^ ~0u) == 0xcbf43926u);
  Link link;
  assert(link.lost(0));
  link.beat(UINT32_MAX - 500);
  assert(!link.lost(499) && link.lost(500));
  assert((Gain{100, 1, 10}.valid()));
  for (auto g : {Gain{0, 1, 0}, Gain{20, 0, 0}, Gain{20, .1f, 1.1f}, Gain{NAN, .25f, 0}, Gain{101, 1, 1},
                 Gain{20, 1, -1}})
    assert(!g.valid());
  Window vel, iq;
  for (int i = 0; i < 20; i++) {
    vel.add(.31f);
    iq.add(i % 2 ? 7 : -7);
    assert(vel.high(.30f, false) == (i == 19));
    assert(iq.high(6, true) == (i == 19));
  }
  for (int i = 0; i < 20; i++)
    iq.add(9);
  assert(!iq.high(6, true));
  Path p;
  std::string status;
  float ph, pk;
  int count = 0;
  while (std::cin >> status >> p.n >> p.ms >> ph >> pk) {
    for (int i = 0; i < p.n; i++)
      assert(std::cin >> p.mm[i].x >> p.mm[i].y);
    Checker check;
    check.begin(p);
    while (!check.tick()) {
    }
    assert(status == check.status);
    if (status == "ok" || status == "speed") {
      assert(fabsf(ph - check.peak[0]) < .002f && fabsf(pk - check.peak[1]) < .002f);
    }
    std::cout << "Studio parity " << status << " (" << p.ms << " ms)\n";
    count++;
  }
  assert(count == 6);
  p.n = 3;
  p.ms = 1000;
  p.mm[0] = {0, 0};
  p.mm[1] = {1, 1};
  p.mm[2] = {0, 1};
  Checker c;
  auto rejected = [&] {
    c.begin(p);
    while (!c.tick()) {
    }
    return !!c.reason;
  };
  assert(rejected());
  p.mm[2] = {0, 0};
  assert(!rejected());
  p.mm[1].x = NAN;
  assert(rejected());
  p.mm[1].x = 1;
  p.ms = 399;
  assert(rejected());
  p.n = 2502;
  assert(rejected());
  std::cout << "Parser, CRC, watchdog, gains and path tests passed\n";
}
