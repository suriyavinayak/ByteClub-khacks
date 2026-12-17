#include <Wire.h>
#include <WiFi.h>
#include <esp_now.h>
#if __has_include(<esp_arduino_version.h>)
#include <esp_arduino_version.h>
#endif
#include "mbedtls/base64.h"

#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>

#define SDA_PIN 21
#define SCL_PIN 22
#define OLED_W 128
#define OLED_H 64
#define OLED_ADDR 0x3C

// Vitals packet
#define PKT_MAGIC        0xA5
#define FLAG_FINGER      (1 << 0)
#define FLAG_HR_OK       (1 << 1)
#define FLAG_SPO2_OK     (1 << 2)
#define FLAG_TEMP_OK     (1 << 3)
#define SIGNAL_TIMEOUT_MS 3000

// Image relay
#define EN_IMG_START  0xB1
#define EN_IMG_CHUNK  0xB2
#define EN_IMG_END    0xB3
#define EN_IMG_REPLY  0xB8
#define MAX_IMG_SIZE  12288
#define ESPNOW_CHUNK  200
#define MAX_CHUNKS    64        // 12288 / 200 rounded up
#define SERIAL_RAW_CHUNK 150   // multiple of 3 — no mid-stream base64 padding

struct __attribute__((packed)) VitalsPacket {
  uint8_t  magic;
  uint8_t  flags;
  uint16_t seq;
  int16_t  heartRate;
  uint8_t  spo2;
  int16_t  tempX10;
};

Adafruit_SSD1306 display(OLED_W, OLED_H, &Wire, -1);
const uint8_t BROADCAST_ADDR[6] = {0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF};

// ---- vitals state ----
static portMUX_TYPE mux = portMUX_INITIALIZER_UNLOCKED;

volatile bool newPacket = false;
VitalsPacket  latest;
unsigned long lastRxMs  = 0;
uint32_t      rxCount   = 0;

// ---- image state ----
uint8_t          imgBuf[MAX_IMG_SIZE];
bool             got[MAX_CHUNKS];
volatile bool    active     = false;
uint8_t          rxId       = 0;
uint32_t         rxSize     = 0;
uint16_t         rxChunks   = 0;
uint32_t         rxCrc      = 0;
volatile uint16_t gotCount  = 0;
int              doneId     = -1;   // id of the last fully delivered image
volatile bool    endPending = false;
volatile uint8_t endId      = 0;
volatile unsigned long imgLastMs   = 0;
unsigned long    imageScreenUntil  = 0;
unsigned long    lastImgDraw       = 0;

static bool linkWasUp = false;

// ---------------- Helpers ----------------
uint32_t crc32Calc(const uint8_t* d, size_t n) {
  uint32_t c = 0xFFFFFFFFUL;
  for (size_t i = 0; i < n; i++) {
    c ^= d[i];
    for (int k = 0; k < 8; k++) {
      c = (c & 1) ? ((c >> 1) ^ 0xEDB88320UL) : (c >> 1);
    }
  }
  return ~c;
}

bool espSend(const uint8_t* d, size_t n) {
  for (int t = 0; t < 25; t++) {
    if (esp_now_send(BROADCAST_ADDR, d, n) == ESP_OK) return true;
    delay(2);
  }
  return false;
}

// status: 0=OK, 1=missing list, 2=CRC mismatch, 3=no session
void sendReply(uint8_t id, uint8_t status, const uint16_t* list, uint8_t count) {
  uint8_t p[4 + 2 * 100];
  p[0] = EN_IMG_REPLY;
  p[1] = id;
  p[2] = status;
  p[3] = count;
  for (uint8_t k = 0; k < count; k++) {
    p[4 + 2 * k] = list[k] & 0xFF;
    p[5 + 2 * k] = (list[k] >> 8) & 0xFF;
  }
  espSend(p, 4 + 2 * count);
}

void drawImageScreen(const char* l1, const char* l2) {
  display.clearDisplay();
  display.setTextColor(SSD1306_WHITE);
  display.setTextSize(1);
  display.setCursor(0, 0);
  display.println("SevaSetu RX - IMAGE");
  display.setCursor(0, 22);
  display.println(l1);
  display.setCursor(0, 38);
  display.println(l2);
  display.display();
}

// ---------------- ESP-NOW receive ----------------
static void handleReceive(const uint8_t* data, int len) {
  if (len < 2) return;

  if (data[0] == PKT_MAGIC) {
    if (len != (int)sizeof(VitalsPacket)) return;
    portENTER_CRITICAL_ISR(&mux);
    memcpy((void*)&latest, data, sizeof(VitalsPacket));
    lastRxMs  = millis();
    rxCount++;
    newPacket = true;
    portEXIT_CRITICAL_ISR(&mux);
    return;
  }

  if (data[0] == EN_IMG_START && len == 12) {
    uint8_t id = data[1];
    if (active && rxId == id) return;             // duplicate START, keep progress
    uint32_t size, crc;
    uint16_t chunks;
    memcpy(&size,   data + 2, 4);
    memcpy(&chunks, data + 6, 2);
    memcpy(&crc,    data + 8, 4);
    if (size == 0 || size > MAX_IMG_SIZE) return;
    if (chunks > MAX_CHUNKS) return;
    memset(got, 0, sizeof(got));
    gotCount  = 0;
    rxId      = id;
    rxSize    = size;
    rxChunks  = chunks;
    rxCrc     = crc;
    imgLastMs = millis();
    active    = true;
    return;
  }

  if (data[0] == EN_IMG_CHUNK && len >= 5) {
    if (!active || data[1] != rxId) return;
    uint16_t idx = (uint16_t)data[2] | ((uint16_t)data[3] << 8);
    if (idx >= rxChunks) return;
    uint32_t off  = (uint32_t)idx * ESPNOW_CHUNK;
    size_t   plen = len - 4;
    if (plen > ESPNOW_CHUNK || off + plen > rxSize) return;
    memcpy(imgBuf + off, data + 4, plen);
    if (!got[idx]) {
      got[idx] = true;
      gotCount++;
    }
    imgLastMs = millis();
    return;
  }

  if (data[0] == EN_IMG_END && len >= 2) {
    endId      = data[1];
    endPending = true;
    return;
  }
}

#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3
void onReceive(const esp_now_recv_info_t* info, const uint8_t* data, int len) {
  handleReceive(data, len);
}
#else
void onReceive(const uint8_t* mac, const uint8_t* data, int len) {
  handleReceive(data, len);
}
#endif

// ---------------- Serial output ----------------
void printJson(const VitalsPacket& p) {
  Serial.print("{\"type\":\"vitals\",\"seq\":");
  Serial.print(p.seq);
  Serial.print(",\"hr\":");
  Serial.print(p.heartRate);
  Serial.print(",\"spo2\":");
  Serial.print(p.spo2);
  Serial.print(",\"temp\":");
  Serial.print(p.tempX10 / 10.0f, 1);
  Serial.print(",\"finger\":");
  Serial.print((p.flags & FLAG_FINGER)   ? 1 : 0);
  Serial.print(",\"hrOk\":");
  Serial.print((p.flags & FLAG_HR_OK)    ? 1 : 0);
  Serial.print(",\"spo2Ok\":");
  Serial.print((p.flags & FLAG_SPO2_OK)  ? 1 : 0);
  Serial.print(",\"tempOk\":");
  Serial.print((p.flags & FLAG_TEMP_OK)  ? 1 : 0);
  Serial.println("}");
}

void printLinkLost() {
  Serial.println("{\"type\":\"link_lost\"}");
}

void emitImageSerial(uint8_t id) {
  Serial.printf("{\"type\":\"image_start\",\"id\":%u,\"size\":%u,\"crc\":%u}\n",
                (unsigned)id, (unsigned)rxSize, (unsigned)rxCrc);

  unsigned char out[SERIAL_RAW_CHUNK * 4 / 3 + 8];
  uint16_t i = 0;
  for (uint32_t off = 0; off < rxSize; off += SERIAL_RAW_CHUNK, i++) {
    size_t n = rxSize - off;
    if (n > SERIAL_RAW_CHUNK) n = SERIAL_RAW_CHUNK;
    size_t olen = 0;
    mbedtls_base64_encode(out, sizeof(out) - 1, &olen, imgBuf + off, n);
    out[olen] = 0;
    Serial.printf("{\"type\":\"image_data\",\"id\":%u,\"i\":%u,\"d\":\"%s\"}\n",
                  (unsigned)id, (unsigned)i, (const char*)out);
  }
  Serial.printf("{\"type\":\"image_end\",\"id\":%u,\"size\":%u,\"crc\":%u}\n",
                (unsigned)id, (unsigned)rxSize, (unsigned)rxCrc);
}

// ---------------- Image END handling (loop context) ----------------
void handleImageEnd(uint8_t id) {
  if (!active && (int)id == doneId) {
    sendReply(id, 0, nullptr, 0);
    return;
  }
  if (!active || id != rxId) {
    sendReply(id, 3, nullptr, 0);
    return;
  }

  uint16_t missing[100];
  uint8_t  mc           = 0;
  uint16_t totalMissing = 0;
  for (uint16_t i = 0; i < rxChunks; i++) {
    if (!got[i]) {
      totalMissing++;
      if (mc < 100) missing[mc++] = i;
    }
  }
  if (totalMissing > 0) {
    sendReply(id, 1, missing, mc);
    char b[28];
    snprintf(b, sizeof(b), "missing %u, retry", (unsigned)totalMissing);
    drawImageScreen("Receiving image", b);
    imageScreenUntil = millis() + 1500;
    return;
  }

  if (crc32Calc(imgBuf, rxSize) != rxCrc) {
    active = false;
    sendReply(id, 2, nullptr, 0);
    drawImageScreen("Image CRC error", "retrying...");
    imageScreenUntil = millis() + 2000;
    return;
  }

  // Complete and verified
  sendReply(id, 0, nullptr, 0);
  drawImageScreen("Image received OK", "Sending to PC...");
  imageScreenUntil = millis() + 4000;
  emitImageSerial(id);
  doneId = id;
  active = false;

  char b[28];
  snprintf(b, sizeof(b), "%.1f KB sent to PC", rxSize / 1024.0f);
  drawImageScreen("Image delivered", b);
  imageScreenUntil = millis() + 5000;
}

// ---------------- Vitals screen ----------------
void drawScreen(const VitalsPacket& p, bool linkUp) {
  display.clearDisplay();
  display.setTextColor(SSD1306_WHITE);
  display.setTextSize(1);
  display.setCursor(0, 0);
  display.print("SevaSetu RX  ");
  display.print(linkUp ? "LINK" : "NO SIGNAL");

  if (!linkUp) {
    display.setCursor(0, 24);
    display.println("Waiting for wearable");
    display.setCursor(0, 40);
    display.print("Packets: ");
    display.print(rxCount);
    display.display();
    return;
  }

  bool finger = p.flags & FLAG_FINGER;
  bool hrOk   = p.flags & FLAG_HR_OK;
  bool spo2Ok = p.flags & FLAG_SPO2_OK;
  bool tempOk = p.flags & FLAG_TEMP_OK;

  display.setCursor(0, 12);
  display.print(finger ? "Finger: OK" : "Finger: none");

  display.setTextSize(2);
  display.setCursor(0, 24);
  display.print("HR ");
  if (finger && hrOk) display.print(p.heartRate); else display.print("--");

  display.setCursor(0, 44);
  display.print("O2 ");
  if (finger && spo2Ok) { display.print(p.spo2); display.print("%"); } else display.print("--");

  display.setTextSize(1);
  display.setCursor(88, 28);
  display.print("T ");
  if (tempOk) display.print(p.tempX10 / 10.0f, 1); else display.print("--");

  display.setCursor(88, 52);
  display.print("#");
  display.print(p.seq);

  display.display();
}

// ---------------- Arduino ----------------
void setup() {
  Serial.begin(115200);
  Wire.begin(SDA_PIN, SCL_PIN);

  if (!display.begin(SSD1306_SWITCHCAPVCC, OLED_ADDR)) {
    Serial.println("# OLED not found");
  }
  display.clearDisplay();
  display.setTextColor(SSD1306_WHITE);
  display.setTextSize(1);
  display.setCursor(0, 0);
  display.println("SevaSetu Receiver v2");
  display.println("Starting...");
  display.display();

  WiFi.mode(WIFI_STA);
  WiFi.disconnect();

  if (esp_now_init() != ESP_OK) {
    Serial.println("# ESP-NOW init failed");
    display.println("ESP-NOW FAILED");
    display.display();
    while (true) delay(1000);
  }

  esp_now_peer_info_t peer = {};
  memcpy(peer.peer_addr, BROADCAST_ADDR, 6);
  peer.channel = 0;
  peer.encrypt = false;
  if (esp_now_add_peer(&peer) != ESP_OK) {
    Serial.println("# ESP-NOW add peer failed");
  }
  esp_now_register_recv_cb(onReceive);

  Serial.print("# Receiver v2 ready. MAC: ");
  Serial.println(WiFi.macAddress());

  memset((void*)&latest, 0, sizeof(latest));
  drawScreen(latest, false);
}

void loop() {
  unsigned long now = millis();

  // 1) Image END: verify, reply, stream to PC
  if (endPending) {
    endPending = false;
    handleImageEnd(endId);
  }

  // 2) Image session timeout
  if (active && now - imgLastMs > 15000) {
    active = false;
    doneId = -1;
    drawImageScreen("Image timeout", "");
    imageScreenUntil = now + 2000;
  }

  // 3) Progress display while chunks are arriving
  if (active && now - lastImgDraw > 250) {
    lastImgDraw = now;
    char b[28];
    snprintf(b, sizeof(b), "chunks %u/%u", (unsigned)gotCount, (unsigned)rxChunks);
    drawImageScreen("Receiving image", b);
    imageScreenUntil = now + 1500;
  }

  // 4) Vitals
  if (newPacket) {
    VitalsPacket p;
    portENTER_CRITICAL(&mux);
    memcpy(&p, (const void*)&latest, sizeof(p));
    newPacket = false;
    portEXIT_CRITICAL(&mux);

    printJson(p);
    linkWasUp = true;
    if (now >= imageScreenUntil) drawScreen(p, true);

  } else if (now >= imageScreenUntil) {
    bool up = (lastRxMs != 0) && (now - lastRxMs < SIGNAL_TIMEOUT_MS);

    if (linkWasUp && !up) {
      printLinkLost();
      linkWasUp = false;
    }

    static unsigned long lastDraw = 0;
    if (!up && now - lastDraw > 1000) {
      lastDraw = now;
      drawScreen(latest, false);
    }
  }

  delay(2);
}
