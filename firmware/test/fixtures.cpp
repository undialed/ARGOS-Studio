// Replay every host line against loop(). Capture all non-telemetry output
// and the last telemetry row in each interval, including its exact fields.
#include "sim.h"
#include <sstream>
using namespace std;
int main(int argc, char **argv) {
  assert(argc == 2);
  string name = argv[1];
  setup();
  bool cold = name == "session" || name == "watchdog" || name == "diagnostic" || name == "home";
  stand(cold);
  session = false;
  heartbeat.seen = false;
  ifstream fixture("../fixtures/" + name + ".txt");
  assert(fixture);
  string line;
  while (getline(fixture, line)) {
    if (line.rfind("> ", 0))
      continue;
    cout << line << '\n';
    string command = line.substr(2);
    Serial.tx.clear();
    if (command == "61 i")
      drive[1].ignoreIdle = true;
    send(command);
    if (command == "!")
      run(50, false);
    if (command == "2 HB")
      run(30);
    if (command == "4 L")
      run(name == "watchdog" ? 1100 : 100, false);
    if (command == "5 H" || command == "6 K")
      run(8000);
    if (command == "9 B")
      run(6000);
    if (command == "10 R")
      run(3000);
    if (command.find("COMMIT") != string::npos)
      run(30);
    if (command == "15 START")
      run(2350);
    if (command == "21 UPDATE")
      run(100);
    if (command == "22 x" || command == "52 HELLO")
      run(2600);
    if (command == "51 C")
      run(2250);
    if (command == "41 GAIN 1 22 .28 .56") {
      for (int i = 0; i < 21; i++)
        frame(0, 9, standQ[0], i ? 0 : 1.4f);
      run(20);
    }
    if (command == "42 GAIN 1 21 .25 .5")
      run(3100);
    if (command == "43 STEP 1 .01")
      run(1250, true, 100);
    if (command == "44 STEP 2 -.01") {
      for (int i = 0; i < 2049; i++)
        frame(1, 9, standQ[1], 0);
      run(100);
    }
    if (command == "61 i") {
      // Keep one drive engaged despite IDLE requests.
      run(700);
    }
    if (command == "62 s") {
      drive[1].ignoreIdle = false;
      run(50);
    }
    istringstream output(Serial.tx);
    auto last = Serial.tx.rfind("T ");
    auto first = Serial.tx.find("T ");
    size_t offset = 0;
    string row;
    while (getline(output, row)) {
      if (row.rfind("T ", 0) || offset == last || (command == "61 i" && offset == first))
        cout << "< " << row << '\n';
      offset += row.size() + 1;
    }
  }
}
