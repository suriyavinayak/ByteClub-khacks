#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include "MAX30100_PulseOximeter.h"
#include <DHT.h>
#include <WiFi.h>
#include <esp_now.h>
#include <esp_wifi.h>
#include <ESPAsyncWebServer.h> // From Code 2

// OLED configuration
#define SCREEN_WIDTH 128
#define SCREEN_HEIGHT 64
#define OLED_RESET    -1
Adafruit_SSD1306 display(SCREEN_WIDTH, SCREEN_HEIGHT, &Wire, OLED_RESET);

// Sensor Objects
PulseOximeter pox;

// DHT11 configuration
#define DHTPIN 4
#define DHTTYPE DHT11
DHT dht(DHTPIN, DHTTYPE);

// SOS Button configuration (Locking switch)
#define SOS_BUTTON_PIN 12

// Timing variables
uint32_t tsLastReport = 0;
#define REPORTING_PERIOD_MS 1000

// Variables for Vitals
float heartRate = 0.0;
float spo2 = 0.0;
float temperature = 0.0;
float humidity = 0.0;
char currentCondition[25] = "NORMAL";

// NEW UNIVERSAL PACKET LAYOUT CONTRACT (Matches Receiver exactly)
typedef struct {
    char nodeId;         // 'Y' = Yokes, 'K' = Karthik, 'C' = Seismic
    float metric1;       // BPM
    float metric2;       // SpO2
    float metric3;       // Temperature
    float metric4;       // Humidity
    char condition[25];  // Status text array
    char msgText[32];    // Persistent text message slot
    bool isSOS;          // High level state flag
} UniversalPacket;

UniversalPacket myData;

// Shouting Address (Broadcast to channel)
uint8_t broadcastAddress[] = {0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF};

// --- IMAGE TRANSMISSION SETTINGS (From Code 2) ---
#define CHUNK_SIZE 240
uint8_t receiverMac[] = {0x68, 0xFE, 0x71, 0xFA, 0x95, 0x08}; // Receiver MAC

AsyncWebServer server(80);
uint8_t* uploadBuffer = nullptr;
size_t uploadSize = 0;
const size_t MAX_IMAGE_SIZE = 36000; // must match receiver's MAX_CHUNKS * CHUNK_SIZE

struct ImagePacket {
  uint16_t chunkIndex;
  uint16_t totalChunks;
  uint8_t  len;
  uint8_t  data[CHUNK_SIZE];
};

void sendImageOverEspNow(uint8_t* buf, size_t size) {
  uint16_t totalChunks = (size + CHUNK_SIZE - 1) / CHUNK_SIZE;
  Serial.printf("Sending %d bytes in %d chunks\n", size, totalChunks);
  for (uint16_t i = 0; i < totalChunks; i++) {
    ImagePacket pkt;
    pkt.chunkIndex = i;
    pkt.totalChunks = totalChunks;
    size_t offset = i * CHUNK_SIZE;
    size_t remaining = size - offset;
    pkt.len = remaining < CHUNK_SIZE ? remaining : CHUNK_SIZE;
    memcpy(pkt.data, buf + offset, pkt.len);
    esp_now_send(receiverMac, (uint8_t*)&pkt, sizeof(pkt));
    delay(15);
  }
  Serial.println("All chunks sent.");
}

void onBeatDetected() {
    // Heartbeat callback
}

void setup() {
    Serial.begin(115200);
    delay(500);
    
    // Allocate buffer memory for incoming web images
    uploadBuffer = (uint8_t*)malloc(MAX_IMAGE_SIZE);
    if (!uploadBuffer) {
      Serial.println("Failed to allocate upload buffer!");
      while (1) delay(1000);
    }

    // Initialize SOS pin with built-in pullup
    pinMode(SOS_BUTTON_PIN, INPUT_PULLUP);
    
    // Initialize I2C with ESP32 default pins for OLED and MAX30100
    Wire.begin(21, 22);
    
    // Initialize DHT11
    dht.begin();

    // 1. Initialize OLED Display
    if(!display.begin(SSD1306_SWITCHCAPVCC, 0x3C)) {
        for(;;);
    }
    display.clearDisplay();
    display.setTextSize(1);
    display.setTextColor(SSD1306_WHITE);
    display.setCursor(0, 0);
    display.println("Booting Yokes Node...");
    display.display();

    // 2. Initialize MAX30100
    if (!pox.begin()) {
        display.clearDisplay();
        display.setCursor(0, 0);
        display.println("MAX30100 Failed!");
        display.display();
        for(;;);
    }
    pox.setOnBeatDetectedCallback(onBeatDetected);

    // 3. Force WiFi to Channel 1 AP_STA Mode to support Web Server + ESP-NOW
    WiFi.mode(WIFI_AP_STA);
    WiFi.softAP("SenderNode", "12345678", 1); // Set AP on channel 1 to match data transmission
    Serial.print("Sender AP IP: ");
    Serial.println(WiFi.softAPIP());

    esp_wifi_set_promiscuous(true);
    esp_wifi_set_channel(1, WIFI_SECOND_CHAN_NONE);
    esp_wifi_set_promiscuous(false);

    if (esp_now_init() != ESP_OK) return;
    
    // Register the shouting broadcast peer on Channel 1
    esp_now_peer_info_t peer = {};
    memcpy(peer.peer_addr, broadcastAddress, 6);
    peer.channel = 1;  
    peer.encrypt = false;
    esp_now_add_peer(&peer);

    // Register the dedicated Image Receiver peer on Channel 1
    esp_now_peer_info_t peerInfo = {};
    memcpy(peerInfo.peer_addr, receiverMac, 6);
    peerInfo.channel = 1;
    peerInfo.encrypt = false;
    esp_now_add_peer(&peerInfo);

    // Configure Node Identification parameters cleanly
    memset(&myData, 0, sizeof(UniversalPacket));
    myData.nodeId = 'Y'; // LOCKED IDENTIFIER FOR YOKES
    strcpy(myData.msgText, "None");

    // --- Web Server Endpoints ---
    server.on("/", HTTP_GET, [](AsyncWebServerRequest *req){
      req->send(200, "text/html", R"HTML(
<!DOCTYPE html>
<html><body>
<h3>Capture and send</h3>
<input type="file" id="fileInput" accept="image/*" capture="environment">
<div id="status">Waiting for photo...</div>
<script>
document.getElementById('fileInput').addEventListener('change', function(e) {
  const file = e.target.files[0];
  if (!file) return;
  document.getElementById('status').innerText = 'Compressing...';

  const img = new Image();
  const reader = new FileReader();
  reader.onload = function(ev) { img.src = ev.target.result; };
  reader.readAsDataURL(file);

  img.onload = function() {
    const MAX_DIM = 240;
    let w = img.width, h = img.height;
    if (w > h) { h = Math.round(h * (MAX_DIM / w)); w = MAX_DIM; }
    else       { w = Math.round(w * (MAX_DIM / h)); h = MAX_DIM; }

    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    canvas.getContext('2d').drawImage(img, 0, 0, w, h);

    canvas.toBlob(function(blob) {
      document.getElementById('status').innerText =
        'Sending ' + Math.round(blob.size/1024) + ' KB...';
      const formData = new FormData();
      formData.append('image', blob, 'capture.jpg');
      fetch('/upload', { method: 'POST', body: formData })
        .then(r => r.text())
        .then(t => document.getElementById('status').innerText = t)
        .catch(err => document.getElementById('status').innerText = 'Error: ' + err);
    }, 'image/jpeg', 0.75);
  };
});
</script>
</body></html>
)HTML");
    });

    server.on("/upload", HTTP_POST,
      [](AsyncWebServerRequest *req){
        req->send(200, "text/plain", "Uploaded " + String(uploadSize) + " bytes, forwarding...");
        if (uploadSize > 0) sendImageOverEspNow(uploadBuffer, uploadSize);
      },
      [](AsyncWebServerRequest *req, String filename, size_t index,
         uint8_t *data, size_t len, bool final) {
        if (index == 0) uploadSize = 0;
        if (uploadSize + len <= MAX_IMAGE_SIZE) {
          memcpy(uploadBuffer + uploadSize, data, len);
          uploadSize += len;
        } else {
          Serial.println("Warning: upload exceeds buffer, truncating.");
        }
      });

    server.begin();
}

void loop() {
    // CRUCIAL: Core background updates run as fast as possible with zero delays
    pox.update();

    // Periodically process, display, and broadcast data
    if (millis() - tsLastReport > REPORTING_PERIOD_MS) {
        tsLastReport = millis();

        // Fetch sensor readouts
        heartRate = pox.getHeartRate();
        spo2 = pox.getSpO2();
        
        float t = dht.readTemperature();
        float h = dht.readHumidity();

        // Safeguard to prevent DHT noise from rendering 0.0 values
        if (!isnan(t) && !isnan(h)) {
            temperature = t;
            humidity = h;
        }

        // Check locking switch status (LOW when closed/pressed to GND)
        bool sosPressed = (digitalRead(SOS_BUTTON_PIN) == LOW);

        // Clear and evaluate health condition state strings
        if (heartRate > 130.0) {
            strcpy(currentCondition, "TACHYCARDIA!!");
        } else if (humidity > 105.0) {
            strcpy(currentCondition, "RESP DISTRESS");
        } else {
            strcpy(currentCondition, "NORMAL");
        }

        // Hydrate data structures safely using the Universal layout
        myData.metric1 = heartRate;
        myData.metric2 = spo2;
        myData.metric3 = temperature;
        myData.metric4 = humidity;
        myData.isSOS = sosPressed;
        strcpy(myData.condition, currentCondition);

        // Display update on Patient Node with Row-Column Grid Alignment
        display.clearDisplay();
        display.setTextColor(SSD1306_WHITE);
        display.setTextSize(1);
        
        if (sosPressed) {
            // SOS Alarm Layout Mode
            display.setCursor(0, 0);
            display.print("Patient: Yokes"); 
            display.drawFastHLine(0, 11, 128, SSD1306_WHITE);
            
            display.setTextSize(2);
            display.setCursor(20, 32);
            display.println("!! SOS !!");
        } else {
            // Clean Grid Dashboard Layout Mode
            // Row 1: Header Info
            display.setCursor(0, 0);
            display.print("PATIENT: Yokes"); 
            display.drawFastHLine(0, 11, 128, SSD1306_WHITE);
            
            // Row 2: Vitals
            display.setCursor(0, 16);
            display.print("BPM  : "); display.print(heartRate, 1);
            display.setCursor(70, 16);
            display.print("SpO2: "); display.print(spo2, 1); display.print("%");
            
            // Row 3: Environment
            display.setCursor(0, 32);
            display.print("Temp : "); display.print(temperature, 1); display.print("C");
            display.setCursor(70, 32);
            display.print("Hum : "); display.print(humidity, 1); display.print("%");
            
            // Row 4: System Diagnostics Status Block
            display.drawFastHLine(0, 48, 128, SSD1306_WHITE);
            display.setCursor(0, 53);
            display.print("STATUS: "); display.print(currentCondition); 
        }
        display.display();

        // Shout the structured parameters out over Channel 1 to Hospital Node
        esp_now_send(broadcastAddress, (uint8_t *) &myData, sizeof(UniversalPacket));
    }
}