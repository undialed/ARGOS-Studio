// Component library for the Wiring workspace.
//
// `verified: true` means the pin data comes from something already checked for ARGOS:
// PCB/DESIGN_NOTES.md (checked against PJRC's pinout card and the S1 datasheet image), the routed
// hub board, or the bench build. Everything else is marked "check datasheet": treat those pins as a
// starting point, not a fact.

export type Role = "controller" | "transceiver" | "canctrl" | "imu" | "host" | "driver" | "motor";

export type CanPort = { name: string; tx: string; rx: string; fd: boolean; note?: string };

export type Part = {
  id: string;
  role: Role;
  name: string;
  summary: string;
  verified: boolean;
  source: string;
  notes?: string[];
  mA3v3?: number;            // rough draw from the controller's 3.3 V pin, if powered there
  controller?: {
    can: CanPort[];
    spi: { cs: string; mosi: string; miso: string; sck: string };
    i2c: { sda: string; scl: string };
    uart: { name: string; rx: string; tx: string };
    spare: string[];         // free GPIO, in order of preference
    budget3v3: number;       // mA available on the 3.3 V pin
    logicV: number;
    fiveVTolerant: boolean;
  };
  transceiver?: {
    fd: boolean;
    pins: { tx: string; rx: string; h: string; l: string; gnd: string; vcc: string; vio?: string };
    vccV: number;            // main supply
    rxOutV: number;          // logic level on its RX output (must be <= controller logic)
    onboard120: boolean;     // termination fitted on the module
  };
  canctrl?: {
    kind: "spi" | "none";
    fd: boolean;
    pins?: { cs: string; si: string; so: string; sck: string; int: string };
    integratedTransceiver?: { name: string; rxOutV: number; onboard120: boolean };
    logicV?: number;
  };
  imu?: { addr: string; pins: { vin: string; gnd: string; sda: string; scl: string; int?: string; rst?: string }; v: number;
    header?: { top?: string[]; bottom: string[] }; // pads in order, left to right, chip side up
    pullups?: string; intNote?: string; rstNote?: string;
    needsInt?: boolean;      // the chip misbehaves if nobody answers INT
  };
  host?: { links: ("usb" | "uart")[]; uart?: { tx: string; rx: string; where: string } };
  driver?: {
    fd: boolean; requiresFd: boolean;
    portIn: string; portOut: string; connector: string;
    pins: { aux?: string; h: string; l: string; gnd: string };
    termination: string;     // how the far end of the bus is terminated on this driver
    canGndNote?: string;
  };
};

const BNO_LINES = {
  needsInt: true,
  intNote: "active low. The chip retries if it isn't answered within about 10 ms, and frequent delays cause errors",
  rstNote: "active low, 10k pull-up on the board. Lets the Teensy restart a stuck IMU",
};

export const PARTS: Part[] = [
  // ---------------------------------------------------------------- controller
  {
    id: "teensy41", role: "controller", name: "Teensy 4.1", verified: true,
    summary: "Real-time CAN master. 3 native CAN controllers (CAN3 is CAN FD).",
    source: "PCB/DESIGN_NOTES.md, checked against PJRC's Teensy 4.1 pinout card",
    notes: ["CAN2 uses Serial1's pins (0/1), so Serial1 is not available.", "Cut the VUSB–VIN pad before powering VIN from a buck while USB is plugged in."],
    controller: {
      can: [
        { name: "CAN1", tx: "22", rx: "23", fd: false },
        { name: "CAN2", tx: "1", rx: "0", fd: false, note: "uses Serial1's pins" },
        { name: "CAN3", tx: "31", rx: "30", fd: true },
      ],
      spi: { cs: "10", mosi: "11", miso: "12", sck: "13" },
      i2c: { sda: "18", scl: "19" },
      uart: { name: "Serial2", rx: "7", tx: "8" },
      spare: ["9", "2", "3", "4", "5", "6", "14", "15", "16"],
      budget3v3: 250, logicV: 3.3, fiveVTolerant: false,
    },
  },

  // ---------------------------------------------------------------- CAN transceivers
  {
    id: "sn65-waveshare", role: "transceiver", name: "Waveshare SN65HVD230 board", verified: true,
    summary: "3.3 V module, classic CAN to 1 Mbit/s, 120 Ω fitted on the board.",
    source: "Your bench build (2026-12-03), PCB/bench_hip_knee_wiring.html",
    notes: ["TX to TX and RX to RX: the labels are from the controller's side."],
    mA3v3: 10,
    transceiver: { fd: false, pins: { tx: "CTX", rx: "CRX", h: "CANH", l: "CANL", gnd: "GND", vcc: "3V3" }, vccV: 3.3, rxOutV: 3.3, onboard120: true },
  },
  {
    id: "tja1051", role: "transceiver", name: "TJA1051T/3", verified: true,
    summary: "The hub PCB's transceiver. 5 V VCC, 3.3 V VIO, CAN FD capable.",
    source: "PCB/ARGOS_PCB.kicad_pcb (U4–U7)",
    notes: ["Needs 5 V on VCC and 3.3 V on VIO. As a loose module, check the board ties VIO to 3.3 V."],
    mA3v3: 1,
    transceiver: { fd: true, pins: { tx: "1 TXD", rx: "4 RXD", h: "7 CANH", l: "6 CANL", gnd: "2 GND", vcc: "3 VCC", vio: "5 VIO" }, vccV: 5, rxOutV: 3.3, onboard120: false },
  },
  {
    id: "mcp2562fd", role: "transceiver", name: "MCP2562FD", verified: false,
    summary: "5 V VDD with a VIO pin for 3.3 V logic, CAN FD capable.",
    source: "Not checked against the datasheet",
    mA3v3: 1,
    transceiver: { fd: true, pins: { tx: "1 TXD", rx: "4 RXD", h: "7 CANH", l: "6 CANL", gnd: "2 VSS", vcc: "3 VDD", vio: "5 VIO" }, vccV: 5, rxOutV: 3.3, onboard120: false },
  },
  {
    id: "tja1050-module", role: "transceiver", name: "TJA1050 blue module", verified: false,
    summary: "Common cheap 5 V module. Its RX output swings to 5 V.",
    source: "Not checked against the datasheet",
    transceiver: { fd: false, pins: { tx: "TX", rx: "RX", h: "CANH", l: "CANL", gnd: "GND", vcc: "VCC" }, vccV: 5, rxOutV: 5, onboard120: true },
  },

  // ---------------------------------------------------------------- 4th bus controller
  {
    id: "mcp2518fd", role: "canctrl", name: "MCP2518FD (SPI)", verified: true,
    summary: "SPI CAN FD controller for the 4th bus, as on the hub PCB. Needs its own transceiver.",
    source: "PCB/DESIGN_NOTES.md (U3, 40 MHz crystal, 10k pull-ups on CS and INT)",
    mA3v3: 10,
    canctrl: { kind: "spi", fd: true, pins: { cs: "nCS", si: "SDI", so: "SDO", sck: "SCK", int: "nINT" }, logicV: 3.3 },
  },
  {
    id: "mcp2515-module", role: "canctrl", name: "MCP2515 + TJA1050 module", verified: false,
    summary: "Cheap SPI module with its own 5 V transceiver. Classic CAN only, 8 MHz crystal.",
    source: "Not checked against the datasheet",
    canctrl: { kind: "spi", fd: false, pins: { cs: "CS", si: "SI", so: "SO", sck: "SCK", int: "INT" }, logicV: 5, integratedTransceiver: { name: "TJA1050", rxOutV: 5, onboard120: true } },
  },
  {
    id: "no-canctrl", role: "canctrl", name: "None: share CAN3", verified: true,
    summary: "No 4th controller. Rear-right shares CAN3 with rear-left (6 S1s on one bus).",
    source: "PCB/full_robot_wiring.html",
    canctrl: { kind: "none", fd: false },
  },

  // ---------------------------------------------------------------- IMU
  // Pin order, address straps and pull-ups were read from each board's published Eagle file; INT, RST
  // and bus rules come from CEVA's BNO08X datasheet v1.16 (1000-3927), sections 1.2.2 and 1.2.4.1.
  {
    id: "bno085", role: "imu", name: "Adafruit BNO085", verified: true,
    summary: "9-axis IMU with on-chip fusion. Use the game rotation vector (no magnetometer).",
    source: "Adafruit's board file (Adafruit-BNO085-PCB) and CEVA's BNO08X datasheet v1.16",
    notes: [
      "The 8308 magnets and battery currents disturb the magnetometer, so use the game rotation vector report.",
      "Leave BT, P0, P1, DI and CS empty. P0 and P1 low selects I²C; pulling DI high changes the address to 0x4B.",
      "3Vo is an output. Don't feed 3.3 V into it.",
    ],
    mA3v3: 15,
    imu: {
      addr: "0x4A", pins: { vin: "VIN", gnd: "GND", sda: "SDA", scl: "SCL", int: "INT", rst: "RST" }, v: 3.3,
      header: { top: ["BT", "P0", "P1", "RST", "DI", "CS"], bottom: ["VIN", "3Vo", "GND", "SCL", "SDA", "INT"] },
      pullups: "10k pull-ups on the board. CEVA suggests 2k to 4k, so add 4.7k to 3.3 V if 400 kHz is unreliable",
      ...BNO_LINES,
    },
  },
  {
    id: "sparkfun-bno086", role: "imu", name: "SparkFun BNO086", verified: true,
    summary: "The same sensor on SparkFun's Qwiic board. Its address is 0x4B, and it takes 3.3 V only.",
    source: "SparkFun's board file (VR IMU Breakout BNO086) and CEVA's BNO08X datasheet v1.16",
    notes: [
      "The 8308 magnets and battery currents disturb the magnetometer, so use the game rotation vector report.",
      "Leave PS0 and PS1 empty: low selects I²C. Closing the ADR jumper changes the address to 0x4A.",
      "No regulator on the board: never give it 5 V. The top edge repeats some pins for SPI.",
    ],
    mA3v3: 15,
    imu: {
      addr: "0x4B", pins: { vin: "3V3", gnd: "GND", sda: "SDA", scl: "SCL", int: "INT", rst: "RST" }, v: 3.3,
      header: { bottom: ["PS0", "PS1", "GND", "3V3", "SDA", "SCL", "RST", "INT"] },
      pullups: "2.2k pull-ups are on the board",
      ...BNO_LINES,
    },
  },
  {
    id: "icm42688", role: "imu", name: "ICM-42688-P", verified: false,
    summary: "6-axis IMU, low noise. Fusion runs on the Teensy.",
    source: "Not checked against the datasheet",
    mA3v3: 3,
    imu: { addr: "0x68", pins: { vin: "VIN", gnd: "GND", sda: "SDA", scl: "SCL", int: "INT1" }, v: 3.3 },
  },
  {
    id: "bmi088", role: "imu", name: "BMI088", verified: false,
    summary: "6-axis IMU built for vibration (drones, legged robots). Two I²C addresses.",
    source: "Not checked against the datasheet",
    mA3v3: 6,
    imu: { addr: "0x18 + 0x68", pins: { vin: "VIN", gnd: "GND", sda: "SDA", scl: "SCL", int: "INT1" }, v: 3.3 },
  },

  // ---------------------------------------------------------------- host computer
  {
    id: "pi4", role: "host", name: "Raspberry Pi 4", verified: true,
    summary: "High-level brain. USB serial today; UART through the hub's Pi socket.",
    source: "PCB/DESIGN_NOTES.md (Pi GPIO14/15 ↔ Teensy Serial2)",
    host: { links: ["uart", "usb"], uart: { tx: "GPIO14 (pin 8)", rx: "GPIO15 (pin 10)", where: "40-pin header" } },
  },
  {
    id: "jetson-orin-nano", role: "host", name: "Jetson Orin Nano", verified: false,
    summary: "Vision computer (face recognition). Connects over USB.",
    source: "UART header pins not checked",
    host: { links: ["usb", "uart"], uart: { tx: "UART1 TXD (pin 8)", rx: "UART1 RXD (pin 10)", where: "40-pin header" } },
  },

  // ---------------------------------------------------------------- motor driver
  {
    id: "odrive-s1", role: "driver", name: "ODrive S1", verified: true,
    summary: "One per joint, on-axis encoder. Classic CAN at 1 Mbit/s.",
    source: "S1 datasheet pinout (PCB/DESIGN_NOTES.md), bench build",
    notes: ["CAN GND is not tied to DC− inside the S1: tie battery − to logic GND at one star point.", "Never daisy-chain power through an S1."],
    driver: { fd: false, requiresFd: false, portIn: "J16", portOut: "J17", connector: "JST-GH 4-pin", pins: { aux: "1 12V AUX", h: "2 CAN_H", l: "3 CAN_L", gnd: "4 GND" }, termination: "DIP switch: 120R" },
  },
  {
    id: "odrive-pro", role: "driver", name: "ODrive Pro", verified: false,
    summary: "Higher-current ODrive. Same CANSimple protocol as the S1.",
    source: "Connector pinout not checked",
    driver: { fd: false, requiresFd: false, portIn: "CAN", portOut: "CAN", connector: "JST-GH 4-pin", pins: { aux: "1", h: "2 CAN_H", l: "3 CAN_L", gnd: "4 GND" }, termination: "DIP switch: 120R" },
  },
  {
    id: "moteus-r411", role: "driver", name: "mjbots moteus r4.11", verified: false,
    summary: "Compact driver that speaks CAN FD only.",
    source: "Connector pinout not checked",
    driver: { fd: true, requiresFd: true, portIn: "CAN A", portOut: "CAN B", connector: "JST-PH 3-pin", pins: { h: "CAN_H", l: "CAN_L", gnd: "GND" }, termination: "120 Ω plug on the last board" },
  },

  // ---------------------------------------------------------------- motor
  {
    id: "eagle8308", role: "motor", name: "EaglePower 8308", verified: true,
    summary: "One per joint. 20 pole pairs (sold as 21).",
    source: "Bench calibration 2026-12-03",
    notes: ["Phase order doesn't matter; calibration finds it. Swap two phases to reverse direction."],
  },
];

export const part = (id: string) => {
  const p = PARTS.find((x) => x.id === id);
  if (!p) throw new Error(`unknown part ${id}`);
  return p;
};
export const partsFor = (role: Role) => PARTS.filter((p) => p.role === role);

export const ROLE_LABEL: Record<Role, string> = {
  controller: "Controller", transceiver: "CAN transceiver", canctrl: "4th CAN controller",
  imu: "IMU", host: "Host computer", driver: "Motor driver", motor: "Motor",
};
