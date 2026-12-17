#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <MPU6050_light.h>
#include "MAX30100_PulseOximeter.h"

// OLED configuration
#define SCREEN_WIDTH 128
#define SCREEN_HEIGHT 64
#define OLED_RESET    -1
Adafruit_SSD1306 display(SCREEN_WIDTH, SCREEN_HEIGHT, &Wire, OLED_RESET);

// Sensor Objects
MPU6050 mpu(Wire);
PulseOximeter pox;

// Timing variables
uint32_t tsLastReport = 0;
#define REPORTING_PERIOD_MS 1000

// Variables for Vitals and Motion Variance
float heartRate = 0.0;
float spo2 = 0.0;
float motionVariance = 0.0;

// Callback function for when a pulse is detected by MAX30100
void onBeatDetected() {
    // Optional: blink an LED or print a dot to indicate a heartbeat
}

void setup() {
    Serial.begin(115200);
    
    // Initialize I2C with ESP32 default pins (SDA: GPIO 21, SCL: GPIO 22)
    Wire.begin(21, 22);

    // 1. Initialize OLED Display
    if(!display.begin(SSD1306_SWITCHCAPVCC, 0x3C)) { // Address 0x3C commonly used
        Serial.println(F("SSD1306 allocation failed"));
        for(;;);
    }
    display.clearDisplay();
    display.setTextSize(1);
    display.setTextColor(SSD1306_WHITE);
    display.setCursor(0,0);
    display.println("Initializing Node...");
    display.display();

    // 2. Initialize MPU6050 (using MPU6050_light)
    byte status = mpu.begin();
    Serial.print(F("MPU6050 status: "));
    Serial.println(status);
    while(status != 0){ } // Stop if MPU6050 initialization fails
    
    display.println("Calibrating MPU6050...");
    display.display();
    delay(1000);
    mpu.calcOffsets(true, true); // Calibrate gyro and accel (keep device still)
    Serial.println(F("MPU6050 Calibration Done!\n"));

    // 3. Initialize MAX30100
    Serial.print("Initializing MAX30100...");
    if (!pox.begin()) {
        Serial.println("FAILED");
        display.println("MAX30100 Failed!");
        display.display();
        for(;;);
    } else {
        Serial.println("SUCCESS");
    }
    pox.setOnBeatDetectedCallback(onBeatDetected);
}

void loop() {
    // CRUCIAL: High-frequency background updates for sensors
    pox.update();
    mpu.update();

    // Calculate real-time motion variance proxy from accelerometer data
    float ax = mpu.getAccX();
    float ay = mpu.getAccY();
    float az = mpu.getAccZ();
    
    // Net acceleration magnitude minus 1G of gravity
    float netAccelMag = sqrt(ax*ax + ay*ay + az*az) - 1.0; 
    motionVariance = netAccelMag * netAccelMag; // Squared magnitude proxy[cite: 7]

    // Periodically update the OLED and Serial outputs
    if (millis() - tsLastReport > REPORTING_PERIOD_MS) {
        tsLastReport = millis();

        // Fetch latest data from the Pulse Oximeter
        heartRate = pox.getHeartRate();
        spo2 = pox.getSpO2();

        // Print to Serial Monitor for tracking/debugging
        Serial.printf("HR: %.1f bpm | SpO2: %.1f %% | Motion Var: %.4f\n", 
                      heartRate, spo2, motionVariance);

        // Update the physical OLED Dashboard display
        display.clearDisplay();
        display.setCursor(0, 0);
        display.setTextSize(1);
        display.println("--- PATIENT VITALS ---");
        display.println("");
        
        display.print("Heart Rate : ");
        display.print(heartRate, 1);
        display.println(" bpm");
        
        display.print("SpO2       : ");
        display.print(spo2, 1);
        display.println(" %");
        
        display.print("Motion Var : ");
        display.println(motionVariance, 4);

        // Quick debug visualization for orientation
        display.println("----------------------");
        display.printf("Angles X:%d Y:%d", (int)mpu.getAngleX(), (int)mpu.getAngleY());
        
        display.display();
    }
}