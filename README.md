# Akıllı Acil Durum Müdahale ve Konum Bildirim Sistemi (IoT_Proje)

ESP8266 NodeMCU tabanlı 3 birimli acil durum algılama, otonom müdahale (gaz vanası kapatma), konum bildirim (`ntfy`), EMQX Cloud Serverless (MQTT/WSS) tabanlı responsive web kontrol paneli, sunucusuz (serverless) Firebase Realtime Database kayıt/aylık özet katmanı ve Google Colab analiz not defterini içeren IoT projesidir.

---

## 1. Proje Mimarisi (3 Birimli Yapı)

Tüm birimler aynı ana taslaktan (`IoT_Proje.ino`) derlenir; kart rolü derleme sırasında `AKTIF_ROL` makrosu ile seçilir:

| Derleme Bayrağı | Rol | Dosya | Donanım ve Pin Özeti | Temel Görev |
| :--- | :--- | :--- | :--- | :--- |
| `-DAKTIF_ROL=1` | `ROL_MASTER` (Antre / Merkez) | `rol_master.h`, `konum_yedek.h` | NEO-6M GPS (`D2`/`D1`), Panik Butonu (`D5`), Uyarı LED (`D6`), Pasif Buzzer (`D7`) | İki katmanlı konum (`GPS_UYDU -> TANIMLI_KONUM`), merkezi sesli/ışıklı uyarı, panik ve `ntfy` bildirimi |
| `-DAKTIF_ROL=2` | `ROL_MUTFAK` (Mutfak) | `rol_mutfak.h` | LM35 (`A0`), IR Alev DO (`D1`), Panik Butonu (`D2`), MQ-2 Gaz DO (`D5`), SG90 Servo Vana (`D6`), Uyarı LED (`D7`) | Gaz/alev/sıcaklık algılama, otonom servo vana kapatma (`500–2400 us`, `detach()`), `ntfy` bildirimi |
| `-DAKTIF_ROL=3` | `ROL_SALON` (Salon) | `rol_salon.h` | MPU-6050 I2C (`SDA=D2/GPIO4`, `SCL=D7/GPIO13`), Su Sensörü (`A0`), Panik Butonu (`D5`), Uyarı LED (`D6`) | Deprem algılama ve ön rapor (`acildurum/rapor/deprem`), su baskını (`>= 200`), otonom `VANA_KAPAT`, `ntfy` bildirimi |

---

## 2. Kurulum ve `gizli_ayarlar.h` Oluşturma

Gerçek Wi-Fi, EMQX ve `ntfy` bilgileri güvenlik nedeniyle depoda tutulmaz. Kurulum için şablon dosyayı kopyalayın:

**Windows PowerShell:**
```powershell
Copy-Item gizli_ayarlar.ornek.h gizli_ayarlar.h
```

**Linux / macOS:**
```bash
cp gizli_ayarlar.ornek.h gizli_ayarlar.h
```

Ardından `gizli_ayarlar.h` dosyasını açıp kendi bilgilerinizi girin:

- `WIFI_AG_ADI` / `WIFI_SIFRESI`: 2.4 GHz Wi-Fi ağ adı ve şifresi
- `MQTT_SUNUCU` / `MQTT_PORT` (`8883`) / `MQTT_KULLANICI` / `MQTT_SIFRE`: EMQX Cloud Serverless TLS bağlantı bilgileri
- `NTFY_KANAL_ADI`: Yalnızca benzersiz `ntfy` kanal adı (`https://ntfy.sh/` ön ekini yazmayın)

> **Not:** `gizli_ayarlar.h` dosyası `.gitignore` içinde tanımlıdır; değişiklikleriniz Git'e eklenmez. Yedek konum koordinatlarını projenize göre düzenlemek isterseniz `konum_yedek.h` dosyasını güncelleyebilirsiniz.

---

## 3. Donanım ve Çalışma Kuralları

- **`GPIO15 / D8` Kullanılmaz:** ESP8266 açılış kilidini önlemek için hiçbir rolde `D8 (GPIO15)` pini kullanılmaz (derleme zamanı `static_assert` koruması mevcuttur).
- **Ortak `GND`:** Tüm sensörler, Mutfak servo motor beslemesi (`VIN` / harici 5V) ve NodeMCU aynı ortak toprak (`GND`) hattına bağlı olmalıdır.
- **Seri İzleme (`115200` baud):** Tüm loglar yazdırılabilir ASCII formatındadır (`guvenliSeriYazdir()`). Yazılım yüklerken seri monitör kapalı tutulmalıdır.
- **Bloklamasız Çalışma:** Kod tabanında `delay()` yoktur; tüm zamanlamalar ve süzgeçler `millis()` tabanlıdır.
- **Çevrimdışı Yerel Kontrol:** Wi-Fi veya EMQX yokken panik butonuna `2000 ms` uzun basarak ya da `115200` baud seri porttan `ALARM_SUSTUR` / `ALARM_SIFIRLA` yazarak yerel alarm kapatılabilir. Çevrimdışı tetiklenen alarmlar 4 kayıtlı sabit `ntfy` kuyruğunda bekletilir ve Wi-Fi gelince sırayla gönderilir.

---

## 4. Derleme ve Yükleme (`arduino-cli`)

**Gereksinimler:**
- `arduino-cli` ve `esp8266:esp8266` kart paketi (`esp8266:esp8266:nodemcuv2`)
- Kütüphaneler: `PubSubClient`, `ArduinoJson` (`Servo`, `Wire` ve `SoftwareSerial` ESP8266 çekirdeğiyle birlikte gelir)

**Derleme komutları (proje kök dizininde):**

```powershell
# 1) Master (Antre)
arduino-cli compile --fqbn esp8266:esp8266:nodemcuv2 --warnings all --build-property "compiler.cpp.extra_flags=-DAKTIF_ROL=1" .

# 2) Mutfak
arduino-cli compile --fqbn esp8266:esp8266:nodemcuv2 --warnings all --build-property "compiler.cpp.extra_flags=-DAKTIF_ROL=2" .

# 3) Salon
arduino-cli compile --fqbn esp8266:esp8266:nodemcuv2 --warnings all --build-property "compiler.cpp.extra_flags=-DAKTIF_ROL=3" .
```

**Karta yükleme örneği (`COM3` yerine kendi portunuzu yazın):**

```powershell
arduino-cli upload -p COM3 --fqbn esp8266:esp8266:nodemcuv2 .
```

*(Yükleme öncesinde ilgili rol bayrağıyla `compile` komutunu çalıştırmış olun veya `compile -u -p COM3` şeklinde birlikte çalıştırın.)*

---

## 5. Web Kontrol Paneli (Yerel ve Google Apps Script)

`akilli_acil_durum_mudahale_ve_iot_kontrol_paneli.html` (ve birebir eşitlenen `apps_script_panel/Panel.html`) dosyası masaüstü, tablet ve mobil (360px+) ekranlarda **responsive** olarak çalışır:

1. **GitHub Pages (Önerilen — Tam Ekran Responsive):** `https://fatih-alperen-tasgin.github.io/IoT_Proje-/` (GitHub deposunda **Settings → Pages → Branch: `main` / `/ (root)` → Save** ile aktifleştirilir; `index.html` otomatik olarak panele yönlendirir ve Apps Script `iframe` kısıtlaması olmadan tam ekran çalışır).
2. **Yerel / Apps Script:** Yerel HTML dosyasını Chrome, Edge veya Firefox ile doğrudan açın ya da `apps_script_panel/` paketini Google Apps Script Web Uygulaması olarak yayınlayın.
3. **Simülasyon Modu:** Açılışta broker bağlantısı olmadan gaz, yangın, deprem, su baskını, vana ve harita senaryolarını test edebilirsiniz.
4. **Canlı Mod (EMQX WSS):** Sağ üstteki **EMQX MQTT Ayarları** düğmesine tıklayıp sunucu adresini, WebSocket TLS portunu (`8084`), kullanıcı adını ve şifreyi girerek bağlanın.
5. **3 Sekmeli Arayüz:**
   - **Kontrol ve İzleme:** Master, Mutfak ve Salon durumları, canlı telemetri, Leaflet haritası, canlı sismograf, uzaktan vana aç/kapat, `ALARM_SUSTUR`, `ALARM_SIFIRLA`, `BUZZER_PASIF`/`BUZZER_AKTIF`, `KALIBRASYON_SIFIRLA`, canlı test komutları (`GAZ_TESTI`, `YANGIN_TESTI`, `DEPREM_TESTI`, `SU_TESTI`, `SISTEM_TESTI`) ve 6 sütunlu olay tablosu + CSV dışa aktarımı.
   - **Geçmiş Olaylar:** Firebase Realtime DB'den salt okunur `GET` ile son `25 / 50 / 100` kayıt (`Europe/Istanbul`), **Ay ve Düğüm filtreleri**, **Aylık Özet kartları** (`Toplam Olay`, `Gerçek Alarm`, `Hatalı Alarm`, `Hatalı Oran %`) ve Apps Script ortamında tek tıkla **Doğrulama** etiketi güncelleme.
   - **Donanım Deney Simülatörü (3 Ünite):** Donanım bağlı olmadan etkileşimli senaryo ve LWT kopma testleri.

---

## 6. Bulut Kayıt ve Analitik Katmanı (Firebase Realtime DB)

Acil durum tepkisini yavaşlatmamak ve ESP8266 belleğini korumak için kartlar doğrudan veritabanına bağlanmaz; **ESP8266 donanım yazılımında hiçbir değişiklik yapılmamıştır.** Kayıt akışı tamamen bulutta (web paneli kapalıyken de) çalışır:

`ESP8266 Kartlar → EMQX Cloud (Kural Motoru + SQL WHERE) → Google Apps Script (doPost) → Firebase Realtime DB`

- **Sunucusuz Ara Katman (`apps_script_panel/Kod.gs`):** Google Apps Script sürekli açık bilgisayar veya kiralık sunucu gerektirmez. `FIREBASE_AUTH` yazma anahtarı, `FIREBASE_DB_URL` ve `WEBHOOK_ANAHTARI` tarayıcıya değil **`ScriptProperties`** içine gizlenir; doğrulanan kayıtlar **`UrlFetchApp.fetch`** ile Firebase'e aktarılır.
- **EMQX Cloud SQL Filtresi:** Yalnızca kritik olaylar arşivlenir (`CEVRIMICI` tekrarları elenir):
  ```sql
  SELECT
    '<WEBHOOK_ANAHTARI>' as anahtar,
    clientid, topic, payload, timestamp
  FROM
    "acildurum/alarm",
    "acildurum/rapor/deprem",
    "acildurum/durum/#"
  WHERE
    topic = 'acildurum/alarm'
    OR topic = 'acildurum/rapor/deprem'
    OR payload = 'CEVRIMDISI'
  ```
- **Veri Şeması:**
  - `/olay_gunlugu`: `zaman_damgasi` (ms), `oturum_id` (`YYYY-AA-GG`), `ay_anahtari` (`YYYY-AA`), `dugum`, `konu`, `olay_tipi` (deprem raporlarında `tahminiSiddet` dahil), `sonuc` (`BEKLEMEDE` / `GERCEK_ALARM` / `HATALI_ALARM` / `TEST`), `payload`.
  - `/aylik_ozet/{YYYY-AA}`: `toplam_alarm`, `gercek_alarm`, `hatali_alarm`, `test_alarm`, `beklemede`, `dugum_bazli`, `tur_bazli`, `son_guncelleme`.
- **Güvenlik Kuralları (`firebase_rtdb_kurallar.json`):** `/olay_gunlugu` ve `/aylik_ozet` için `.read: true`, `.write: false` uygulanır; dışarıdan/tarayıcıdan yazma kapalıdır. Apps Script üzerindeki `kayitSonucunuGuncelle(kayitId, yeniSonuc)` fonksiyonu etiketi güncellerken aylık özet sayaçlarını da senkronlar.
- **Kurulum Özeti:**
  1. `firebase_rtdb_kurallar.json` içeriğini Firebase Console → **Realtime Database → Rules** altında yayınlayın.
  2. `Kod.gs` ve `Panel.html` dosyalarını Apps Script'e yükleyip `firebaseKurulumuYap(dbUrl, authToken)` çalıştırın ve yeni sürüm dağıtın.
  3. EMQX Cloud → **Data Integration → HTTP Server** bağlayıcısına Apps Script `/exec` URL'sini tanımlayıp yukarıdaki SQL kuralını bağlayın (`webhookAnahtariniYenile()` ile anahtar tek tıkla yenilenebilir).

---

## 7. Google Colab ile Aylık Olay Analizi

Biriken `/olay_gunlugu.json` verilerinden grafik ve CSV özeti üretmek için `colab_olay_analizi.ipynb` not defteri kullanılabilir (Colab 7/24 kayıt tutucu değil, salt okunur analiz aracıdır):

1. [colab.research.google.com](https://colab.research.google.com) → **GitHub** sekmesinden bu depoyu ve **`colab_olay_analizi.ipynb`** dosyasını açın.
2. 2. hücredeki `FIREBASE_DB_URL` alanına salt okunur Firebase Realtime DB adresinizi yazın (boş bırakılırsa yerleşik örnek veriyle çalışır; yazma anahtarı gerekmez).
3. **Çalışma zamanı → Tümünü çalıştır** (`Ctrl+F9`) ile aylık özet tablosunu, 3 grafiği (aylık toplam/hatalı alarm, düğüm dağılımı, saatlik yoğunluk) ve `aylik_alarm_ozeti.csv` dosyasını üretin.
