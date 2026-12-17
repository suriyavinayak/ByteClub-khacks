#include <WiFi.h>
#include <esp_now.h>
#include <esp_wifi.h>
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <FirebaseESP32.h> // Uncomment once you add the Firebase library

#define SDA_PIN 21
#define SCL_PIN 22
#define BUZZER_PIN 15  

// --- NETWORK & FIREBASE CONFIGURATION CONFIG ---
#define WIFI_SSID "Sivabalan"          // MUST BE OPERATING ON WI-FI CHANNEL 1
#define WIFI_PASSWORD "123456123456"
#define FIREBASE_HOST "medilink-b0c4b-default-rtdb.asia-southeast1.firebasedatabase.app"
#define FIREBASE_AUTH "4PEU6TBJqIwF7TACEcG4Eory7ctetzhNE3PnrUl5"

Adafruit_SSD1306 display(128, 64, &Wire, -1);

// FORCE RECEIVER MAC IDENTITY CONTRACT 
uint8_t customMac[] = {0x68, 0xFE, 0x71, 0xFA, 0x95, 0x08};

// STRUCT 1: Universal Sensor Packet Layout
typedef struct {
    char nodeId;         
    float metric1;       // Y: BPM       | K: ECG
    float metric2;       // Y: SpO2      | K: AirQuality
    float metric3;       // Y: Temp      | K: N/A
    float metric4;       // Y: Hum       | K: N/A
    char condition[25];  
    char msgText[32];    
    bool isSOS;          
} UniversalPacket;

// STRUCT 2: Image Transmission Packet Layout
#define CHUNK_SIZE 240
struct ImagePacket {
  uint16_t chunkIndex;
  uint16_t totalChunks;
  uint8_t  len;
  uint8_t  data[CHUNK_SIZE];
};

// Isolated Memory Storage Spaces
volatile UniversalPacket nodeYokes;
volatile UniversalPacket nodeKarthik;

volatile unsigned long lastYokesTime = 0;
volatile unsigned long lastKarthikTime = 0;
volatile bool newDataAvailable = false;

// Image Assembly Parameters to Sync to Firebase
volatile uint16_t totalChunksExpected = 0;
volatile uint16_t chunksReceivedCount = 0;
volatile size_t totalImageBytes = 0;
volatile bool sendImageMetadataToFirebase = false;

// Image Pop-up Timing Flags
unsigned long imageNotificationStartTime = 0;
bool showingImageNotification = false;

// Unified Dynamic Inbound Data Parser Route
void onReceive(const esp_now_recv_info *info, const uint8_t *data, int len) {
    // 1. Check for Sensor Telemetry Packets
    if (len == sizeof(UniversalPacket)) {
        UniversalPacket tempPkt;
        memcpy(&tempPkt, data, sizeof(UniversalPacket));
        
        if (tempPkt.nodeId == 'Y') {
            memcpy((void*)&nodeYokes, &tempPkt, sizeof(UniversalPacket));
            lastYokesTime = millis();
            newDataAvailable = true;
        } 
        else if (tempPkt.nodeId == 'K') {
            memcpy((void*)&nodeKarthik, &tempPkt, sizeof(UniversalPacket));
            lastKarthikTime = millis();
            newDataAvailable = true;
        }
    } 
    // 2. Check for Image Data Packets
    else if (len == sizeof(ImagePacket)) {
        ImagePacket imgPkt;
        memcpy(&imgPkt, data, sizeof(ImagePacket));
        
        if (imgPkt.chunkIndex == 0) {
            chunksReceivedCount = 0;
            totalImageBytes = 0;
            totalChunksExpected = imgPkt.totalChunks;
        }
        
        chunksReceivedCount++;
        totalImageBytes += imgPkt.len;

        if (imgPkt.chunkIndex == imgPkt.totalChunks - 1) {
            sendImageMetadataToFirebase = true;
        }
    }
}

void setup() {
    Serial.begin(115200);
    pinMode(BUZZER_PIN, OUTPUT);
    digitalWrite(BUZZER_PIN, LOW);

    memset((void*)&nodeYokes, 0, sizeof(UniversalPacket));
    memset((void*)&nodeKarthik, 0, sizeof(UniversalPacket));

    Wire.begin(SDA_PIN, SCL_PIN);
    if(!display.begin(SSD1306_SWITCHCAPVCC, 0x3C)) {
        for(;;);
    }
    
    display.clearDisplay();
    display.setTextSize(1);
    display.setTextColor(SSD1306_WHITE);
    display.setCursor(0, 0);
    display.println("Gateway Booting...");
    display.println("Connecting to Cloud...");
    display.display();

    WiFi.mode(WIFI_AP_STA);
    esp_wifi_set_mac(WIFI_IF_STA, customMac);
    esp_wifi_set_mac(WIFI_IF_AP, customMac);
    
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
    unsigned long startAttemptTime = millis();
    while (WiFi.status() != WL_CONNECTED && millis() - startAttemptTime < 5000) {
        delay(100);
    }

    esp_wifi_set_promiscuous(true);
    esp_wifi_set_channel(1, WIFI_SECOND_CHAN_NONE); 
    esp_wifi_set_promiscuous(false);

    // Initialize Firebase Connection Context
    // Firebase.begin(FIREBASE_HOST, FIREBASE_AUTH);
    // Firebase.reconnectWiFi(true);

    if (esp_now_init() != ESP_OK) return;
    esp_now_register_recv_cb(onReceive);
}

void loop() {
    unsigned long currentMillis = millis();

    bool yokesActive = (currentMillis - lastYokesTime < 4000) && (nodeYokes.nodeId == 'Y');
    bool karthikActive = (currentMillis - lastKarthikTime < 4000) && (nodeKarthik.nodeId == 'K');

    // Trigger image flags execution and step into the 2-second alert window
    if (sendImageMetadataToFirebase) {
        sendImageMetadataToFirebase = false;
        showingImageNotification = true;
        imageNotificationStartTime = currentMillis;
        
        // --- FIREBASE PUSH LOGIC FOR IMAGES ---
        // Firebase.setBool(firebaseData, "/patients/yokes/image/newReady", true);
        // Firebase.setInt(firebaseData, "/patients/yokes/image/sizeBytes", totalImageBytes);
        Serial.printf("Firebase Updated: Image Transmission Complete (%d Bytes)\n", totalImageBytes);
    }

    // Auto-clear notification gate after exactly 2000 milliseconds
    if (showingImageNotification && (currentMillis - imageNotificationStartTime >= 2000)) {
        showingImageNotification = false;
        newDataAvailable = true; // Force-refresh display back to normal grid
    }

    if (newDataAvailable || showingImageNotification || (currentMillis % 500 == 0)) {
        newDataAvailable = false;

        String yokesCond = String((char*)nodeYokes.condition);
        String karthikCond = String((char*)nodeKarthik.condition);

        bool yokesSOS = (yokesActive && nodeYokes.isSOS);
        bool karthikSOS = (karthikActive && nodeKarthik.isSOS);

        bool yokesCritical = (yokesActive && (yokesCond == "TACHYCARDIA!!" || yokesCond == "RESP DISTRESS"));
        bool karthikCritical = (karthikActive && karthikCond == "CRITICAL ALERT");

        display.clearDisplay();
        display.setTextColor(SSD1306_WHITE);

        // --- PRIORITY 1: GLOBAL SOS EMERGENCY BUTTON PRESS ---
        if (yokesSOS || karthikSOS) {
            digitalWrite(BUZZER_PIN, HIGH);
            display.setTextSize(2);
            display.setCursor(20, 10);
            display.println("!! SOS !!");
            display.setTextSize(1);
            display.setCursor(10, 40);
            if (yokesSOS && karthikSOS) display.println("EMERGENCY: BOTH NODES");
            else if (yokesSOS) display.println("EMERGENCY: YOKES");
            else display.println("EMERGENCY: KARTHIK");
            display.display();
        } 
        // --- PRIORITY 2: CRITICAL THRESHOLD METRIC VIOLATION ---
        else if (yokesCritical || karthikCritical) {
            digitalWrite(BUZZER_PIN, HIGH);
            display.setTextSize(2);
            display.setCursor(0, 0);
            display.println("!CRITICAL!");
            display.drawFastHLine(0, 18, 128, SSD1306_WHITE);
            
            display.setTextSize(1);
            display.setCursor(0, 24);
            if (yokesCritical) {
                display.printf("NODE: YOKES\n");
                display.printf("STAT: %s\n", yokesCond.c_str());
                display.printf("BPM : %.1f | SpO2: %.1f%%\n", nodeYokes.metric1, nodeYokes.metric2);
            } else {
                display.printf("NODE: KARTHIK\n");
                display.printf("STAT: %s\n", karthikCond.c_str());
                display.printf("ECG : %.0f | AirQ: %.0f%%\n", nodeKarthik.metric1, nodeKarthik.metric2);
            }
            display.display();
        } 
        // --- PRIORITY 3: TEMPORARY 2-SECOND IMAGE POPUP WINDOW ---
        else if (showingImageNotification) {
            digitalWrite(BUZZER_PIN, LOW);
            display.setTextSize(1);
            display.setCursor(12, 10);
            display.println(">> IMAGE RECEIVED <<");
            display.drawFastHLine(0, 24, 128, SSD1306_WHITE);
            
            display.setCursor(0, 34);
            display.printf("Source: Yokes Node\n");
            display.printf("Payload: %d Bytes\n", totalImageBytes);
            display.printf("Chunks: %d Packets", chunksReceivedCount);
            display.display();
        }
        // --- PRIORITY 4: STANDARD PATIENT MONITORING GRID DISPLAY ---
        else {
            digitalWrite(BUZZER_PIN, LOW);
            
            // Top Half: Yokes Telemetry
            display.setTextSize(1);
            display.setCursor(0, 0);
            display.println("YOKES MONITOR");
            display.drawFastHLine(0, 9, 128, SSD1306_WHITE);
            
            if (yokesActive) {
                display.setCursor(0, 12);
                display.printf("BPM:%.1f ", nodeYokes.metric1);
                display.setCursor(68, 12);
                display.printf("SpO2:%.1f%%", nodeYokes.metric2);
                
                display.setCursor(0, 22);
                display.printf("T:%.1fC ", nodeYokes.metric3);
                display.setCursor(68, 22);
                display.printf("H:%.1f%% [%s]", nodeYokes.metric4, yokesCond.c_str());
            } else {
                display.setCursor(0, 16);
                display.println("Node [Yokes]: Offline");
            }
            
            // Central Border Line
            display.drawFastHLine(0, 32, 128, SSD1306_WHITE);
            
            // Bottom Half: Karthik Telemetry
            display.setCursor(0, 35);
            display.println("KARTHIK MONITOR");
            display.drawFastHLine(0, 44, 128, SSD1306_WHITE);
            
            if (karthikActive) {
                display.setCursor(0, 47);
                display.printf("ECG : %.0f", nodeKarthik.metric1);
                display.setCursor(68, 47);
                display.printf("AirQ: %.0f%%", nodeKarthik.metric2);
                
                display.setCursor(0, 56);
                display.printf("MSG : %s", (char*)nodeKarthik.msgText);
            } else {
                display.setCursor(0, 50);
                display.println("Node [Karthik]: Offline");
            }
            display.display();
        }
    }
    delay(30);
}