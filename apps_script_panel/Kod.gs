/**
 * Akilli Acil Durum Mudahale ve IoT Kontrol Paneli
 * Google Apps Script Web Uygulamasi (Panel + EMQX Cloud Webhook -> Firebase Realtime DB)
 */

var ZAMAN_DILIMI = 'Europe/Istanbul';
var FIREBASE_YOLU = '/olay_gunlugu.json';
var FIREBASE_AYLIK_OZET_YOLU = '/aylik_ozet/';
var MAKS_YUK_UZUNLUGU = 8192;
var MAKS_PAYLOAD_UZUNLUGU = 1000;
var OZELLIK_ANAHTAR = 'WEBHOOK_ANAHTARI';
var OZELLIK_DB_URL = 'FIREBASE_DB_URL';
var OZELLIK_DB_AUTH = 'FIREBASE_AUTH';
var OZELLIK_SON_DURUM = 'SON_DOPOST_DURUM';
var GECERLI_SONUCLAR = ['BEKLEMEDE', 'GERCEK_ALARM', 'HATALI_ALARM', 'TEST'];

/**
 * doPost sonucunu gizli bilgi icermeden Cloud gunlugune ve ScriptProperties'e kaydeder.
 */
function doPostDurumKaydet(mesaj) {
  var guvenliMesaj = metinTemizle(mesaj, 300);
  try {
    console.log(guvenliMesaj);
  } catch (e1) {
    // Cloud gunlugu kullanilamiyorsa sessiz gec; ScriptProperties kaydi esas alinir.
  }
  try {
    PropertiesService.getScriptProperties().setProperty(
      OZELLIK_SON_DURUM,
      new Date().toISOString() + ' | ' + guvenliMesaj
    );
  } catch (e2) {
    // Tanilama yazimi ana webhook akisini bozmamalidir.
  }
}

function doGet(e) {
  return HtmlService.createHtmlOutputFromFile('Panel')
    .setTitle('Akıllı Acil Durum Müdahale ve IoT Kontrol Paneli')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/**
 * JSON yanit nesnesi olusturur.
 */
function jsonYanitOlustur(nesne) {
  return ContentService.createTextOutput(JSON.stringify(nesne))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * Metni temizler ve ust uzunluk sinirini uygular.
 */
function metinTemizle(deger, maksUzunluk) {
  if (deger === null || deger === undefined) {
    return '';
  }

  var sinir = (typeof maksUzunluk === 'number' && maksUzunluk > 0) ? maksUzunluk : MAKS_PAYLOAD_UZUNLUGU;
  var temiz = String(deger).trim();

  if (temiz.length > sinir) {
    return temiz.substring(0, sinir);
  }

  return temiz;
}

/**
 * Yalnizca HTTPS Firebase Realtime Database adreslerini kabul eder ve sondaki '/' isaretini siler.
 */
function firebaseUrlTemizle(hamUrl) {
  var temiz = metinTemizle(hamUrl, 256).replace(/\/+$/, '');
  if (!temiz) {
    return '';
  }

  var gecerliMi = /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*\.(firebaseio\.com|firebasedatabase\.app)$/i.test(temiz);
  return gecerliMi ? temiz : '';
}

/**
 * Beklenen ve gelen webhook anahtarini sabit uzunluklu karakter karsilastirmasiyla dogrular.
 */
function anahtarEslesiyorMu(beklenen, gelen) {
  if (typeof beklenen !== 'string' || typeof gelen !== 'string') {
    return false;
  }

  var temizBeklenen = beklenen.trim();
  var temizGelen = gelen.trim();
  if (!temizBeklenen || !temizGelen) {
    return false;
  }

  var enBuyukUzunluk = Math.max(temizBeklenen.length, temizGelen.length);
  var fark = temizBeklenen.length ^ temizGelen.length;

  for (var i = 0; i < enBuyukUzunluk; i++) {
    var b = i < temizBeklenen.length ? temizBeklenen.charCodeAt(i) : 0;
    var g = i < temizGelen.length ? temizGelen.charCodeAt(i) : 0;
    fark |= (b ^ g);
  }

  return fark === 0;
}

/**
 * Dugum adini okunabilir standart bicime cevirir.
 */
function dugumAdiNormalizeEt(hamDugum) {
  var temiz = metinTemizle(hamDugum, 80);
  if (!temiz) {
    return 'Bilinmiyor';
  }

  var kucuk = temiz.toLowerCase();
  if (kucuk === 'master' || kucuk.indexOf('master') !== -1) {
    return 'Master';
  }
  if (kucuk === 'mutfak' || kucuk.indexOf('mutfak') !== -1) {
    return 'Mutfak';
  }
  if (kucuk === 'salon' || kucuk.indexOf('salon') !== -1) {
    return 'Salon';
  }

  return temiz;
}

/**
 * EMQX Cloud Webhook JSON govdesini Firebase Realtime DB kayit semasina donusturur.
 * Sema alanlari: zaman_damgasi, oturum_id, dugum, konu, olay_tipi, payload
 */
function emqxKaydiOlustur(hamVeri) {
  var ts = Number(hamVeri.timestamp);
  var zamanDamgasi = (isFinite(ts) && ts > 0) ? Math.floor(ts) : Date.now();
  var tarihNesnesi = new Date(zamanDamgasi);
  if (isNaN(tarihNesnesi.getTime())) {
    zamanDamgasi = Date.now();
    tarihNesnesi = new Date(zamanDamgasi);
  }

  var konu = metinTemizle(hamVeri.topic || hamVeri.event || 'bilinmiyor', 160) || 'bilinmiyor';
  var oturumId = metinTemizle(hamVeri.oturum_id, 64);
  if (!oturumId) {
    oturumId = Utilities.formatDate(tarihNesnesi, ZAMAN_DILIMI, 'yyyy-MM-dd');
  }

  var hamDugum = hamVeri.clientid || '';
  var olayTipi = hamVeri.event || '';
  var hamYukMetni = '';
  var yuk = hamVeri.payload;

  // Payload JSON metni/nesnesi ise ic alanlari coz; aksi halde ham metni koru.
  if (yuk !== null && yuk !== undefined) {
    var yukNesne = null;

    if (typeof yuk === 'object') {
      yukNesne = yuk;
      try {
        hamYukMetni = JSON.stringify(yuk);
      } catch (hata) {
        hamYukMetni = '';
      }
    } else if (typeof yuk === 'string') {
      hamYukMetni = yuk.trim();
      if (hamYukMetni.charAt(0) === '{') {
        try {
          yukNesne = JSON.parse(hamYukMetni);
        } catch (hata) {
          yukNesne = null;
        }
      }
      if (!yukNesne && !olayTipi) {
        olayTipi = hamYukMetni;
      }
    } else {
      hamYukMetni = String(yuk);
      if (!olayTipi) {
        olayTipi = hamYukMetni;
      }
    }

    if (yukNesne && typeof yukNesne === 'object') {
      if (yukNesne.cihaz || yukNesne.sonOlayCihaz) {
        hamDugum = yukNesne.cihaz || yukNesne.sonOlayCihaz;
      }
      if (yukNesne.olay || yukNesne.sebep || yukNesne.sonOlay || yukNesne.durum || yukNesne.tahminiSiddet) {
        olayTipi = yukNesne.olay || yukNesne.sebep || yukNesne.sonOlay || yukNesne.durum || yukNesne.tahminiSiddet;
      }
    }
  }

  // Konu yolundan (ornek: acildurum/durum/salon) dugum adi eksikse son parcayi al.
  if (!hamDugum && konu.indexOf('/') !== -1) {
    var parcalar = konu.split('/');
    var sonParca = parcalar[parcalar.length - 1];
    if (sonParca) {
      hamDugum = sonParca;
    }
  }

  if (!olayTipi) {
    olayTipi = konu;
  }

  var ayAnahtari = Utilities.formatDate(tarihNesnesi, ZAMAN_DILIMI, 'yyyy-MM');
  var temizOlayTipi = metinTemizle(olayTipi, 160);
  var varsayilanSonuc = (temizOlayTipi.toUpperCase().indexOf('TEST') !== -1) ? 'TEST' : 'BEKLEMEDE';

  return {
    zaman_damgasi: zamanDamgasi,
    oturum_id: metinTemizle(oturumId, 64),
    ay_anahtari: ayAnahtari,
    dugum: dugumAdiNormalizeEt(hamDugum),
    konu: konu,
    olay_tipi: temizOlayTipi,
    sonuc: varsayilanSonuc,
    payload: metinTemizle(hamYukMetni, MAKS_PAYLOAD_UZUNLUGU)
  };
}

/**
 * Firebase yol anahtarlarinda yasak karakterleri (., #, $, [, ], /) guvenli alt cizgiye cevirir.
 */
function firebaseAnahtarTemizle(deger) {
  var temiz = metinTemizle(deger, 64).replace(/[.#$\[\]\/]/g, '_');
  return temiz || 'BILINMIYOR';
}

/**
 * Sonuc etiketine karsilik gelen aylik ozet sayac alanini dondurur.
 */
function sonucSayacAlani(sonuc) {
  if (sonuc === 'GERCEK_ALARM') return 'gercek_alarm';
  if (sonuc === 'HATALI_ALARM') return 'hatali_alarm';
  if (sonuc === 'TEST') return 'test_alarm';
  return 'beklemede';
}

/**
 * Firebase Realtime DB /aylik_ozet/<YYYY-AA> dugumundeki aylik sayaclari gunceller.
 * oncekiSonuc bos ise yeni kayit eklenir; dolu ise yalnizca sonuc etiketi degisimi islenir.
 */
function aylikOzetiGuncelle(dbUrl, dbAuth, ayAnahtari, dugum, olayTipi, oncekiSonuc, yeniSonuc) {
  var temizAy = metinTemizle(ayAnahtari, 16);
  if (!/^\d{4}-\d{2}$/.test(temizAy)) {
    return false;
  }

  var hedefUrl = dbUrl + FIREBASE_AYLIK_OZET_YOLU + encodeURIComponent(temizAy) + '.json';
  if (dbAuth) {
    hedefUrl += '?auth=' + encodeURIComponent(dbAuth);
  }

  var mevcut = null;
  try {
    var okuma = UrlFetchApp.fetch(hedefUrl, { method: 'get', muteHttpExceptions: true });
    if (okuma.getResponseCode() >= 200 && okuma.getResponseCode() < 300) {
      var metin = okuma.getContentText();
      if (metin && metin !== 'null') {
        mevcut = JSON.parse(metin);
      }
    }
  } catch (e1) {
    mevcut = null;
  }

  var ozet = (mevcut && typeof mevcut === 'object') ? mevcut : {};
  ozet.ay = temizAy;
  ozet.toplam_alarm = Number(ozet.toplam_alarm) || 0;
  ozet.gercek_alarm = Number(ozet.gercek_alarm) || 0;
  ozet.hatali_alarm = Number(ozet.hatali_alarm) || 0;
  ozet.test_alarm = Number(ozet.test_alarm) || 0;
  ozet.beklemede = Number(ozet.beklemede) || 0;
  ozet.dugum_bazli = (ozet.dugum_bazli && typeof ozet.dugum_bazli === 'object') ? ozet.dugum_bazli : {};
  ozet.tur_bazli = (ozet.tur_bazli && typeof ozet.tur_bazli === 'object') ? ozet.tur_bazli : {};

  if (!oncekiSonuc) {
    ozet.toplam_alarm += 1;
    var dugumAnahtar = firebaseAnahtarTemizle(dugum);
    var turAnahtar = firebaseAnahtarTemizle(olayTipi);
    ozet.dugum_bazli[dugumAnahtar] = (Number(ozet.dugum_bazli[dugumAnahtar]) || 0) + 1;
    ozet.tur_bazli[turAnahtar] = (Number(ozet.tur_bazli[turAnahtar]) || 0) + 1;
    var yeniAlan = sonucSayacAlani(yeniSonuc);
    ozet[yeniAlan] = (Number(ozet[yeniAlan]) || 0) + 1;
  } else if (oncekiSonuc !== yeniSonuc) {
    var eskiAlan = sonucSayacAlani(oncekiSonuc);
    var hedefAlan = sonucSayacAlani(yeniSonuc);
    ozet[eskiAlan] = Math.max(0, (Number(ozet[eskiAlan]) || 0) - 1);
    ozet[hedefAlan] = (Number(ozet[hedefAlan]) || 0) + 1;
  }

  ozet.son_guncelleme = Date.now();

  try {
    var yazma = UrlFetchApp.fetch(hedefUrl, {
      method: 'put',
      contentType: 'application/json',
      payload: JSON.stringify(ozet),
      muteHttpExceptions: true
    });
    return yazma.getResponseCode() >= 200 && yazma.getResponseCode() < 300;
  } catch (e2) {
    return false;
  }
}

/**
 * EMQX Cloud Webhook HTTP POST isteklerini dogrulayip Firebase Realtime DB'ye aktarir.
 */
function doPost(e) {
  if (!e || !e.postData || typeof e.postData.contents !== 'string') {
    doPostDurumKaydet('[doPost] RED: Bos istek govdesi (postData yok).');
    return jsonYanitOlustur({ ok: false, hata: 'Bos istek govdesi.' });
  }

  var govde = e.postData.contents.trim();
  if (!govde) {
    doPostDurumKaydet('[doPost] RED: Bos istek govdesi (icerik bos).');
    return jsonYanitOlustur({ ok: false, hata: 'Bos istek govdesi.' });
  }

  if (govde.length > MAKS_YUK_UZUNLUGU) {
    doPostDurumKaydet('[doPost] RED: Govde boyutu asti (' + govde.length + ' karakter).');
    return jsonYanitOlustur({ ok: false, hata: 'Istek govdesi izin verilen boyutu asti.' });
  }

  var ozellikler = PropertiesService.getScriptProperties();
  var dbUrl = firebaseUrlTemizle(ozellikler.getProperty(OZELLIK_DB_URL) || '');
  var beklenenAnahtar = ozellikler.getProperty(OZELLIK_ANAHTAR) || '';
  var dbAuth = (ozellikler.getProperty(OZELLIK_DB_AUTH) || '').trim();

  if (!dbUrl || !beklenenAnahtar.trim()) {
    doPostDurumKaydet('[doPost] RED: Kurulum eksik (dbUrlVar=' + Boolean(dbUrl) + ', anahtarVar=' + Boolean(beklenenAnahtar.trim()) + ').');
    return jsonYanitOlustur({
      ok: false,
      hata: 'Kurulum tamamlanmamis. Once firebaseKurulumuYap fonksiyonunu calistirin.'
    });
  }

  var hamVeri;
  try {
    hamVeri = JSON.parse(govde);
  } catch (hata) {
    doPostDurumKaydet('[doPost] RED: Gecersiz JSON govdesi (uzunluk=' + govde.length + ').');
    return jsonYanitOlustur({ ok: false, hata: 'Gecersiz JSON govdesi.' });
  }

  if (!hamVeri || typeof hamVeri !== 'object' || Array.isArray(hamVeri)) {
    doPostDurumKaydet('[doPost] RED: JSON nesnesi bekleniyordu.');
    return jsonYanitOlustur({ ok: false, hata: 'JSON nesnesi bekleniyor.' });
  }

  // Apps Script doPost ozel HTTP basliklarini acmadigi icin anahtar URL parametresi veya govdeden okunur.
  var paramAnahtarlar = (e.parameter && typeof e.parameter === 'object') ? Object.keys(e.parameter) : [];
  var gelenAnahtar = (e.parameter && e.parameter.anahtar) ? e.parameter.anahtar : hamVeri.anahtar;
  if (!anahtarEslesiyorMu(beklenenAnahtar, gelenAnahtar)) {
    doPostDurumKaydet(
      '[doPost] RED: Yetkisiz istek (anahtarGeldiMi=' + Boolean(gelenAnahtar) +
      ', paramAdlari=' + JSON.stringify(paramAnahtarlar) +
      ', govdeAnahtarVar=' + Boolean(hamVeri.anahtar) + ').'
    );
    return jsonYanitOlustur({ ok: false, hata: 'Yetkisiz istek.' });
  }

  var kayit = emqxKaydiOlustur(hamVeri);
  var hedefUrl = dbUrl + FIREBASE_YOLU;
  if (dbAuth) {
    hedefUrl += '?auth=' + encodeURIComponent(dbAuth);
  }

  var yanit;
  try {
    yanit = UrlFetchApp.fetch(hedefUrl, {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify(kayit),
      muteHttpExceptions: true
    });
  } catch (hata) {
    doPostDurumKaydet('[doPost] RED: Firebase baglanti hatasi: ' + metinTemizle(hata && hata.message ? hata.message : hata, 200));
    return jsonYanitOlustur({ ok: false, hata: 'Firebase baglanti hatasi.' });
  }

  var kod = yanit.getResponseCode();
  if (kod < 200 || kod >= 300) {
    var hataOzeti = '';
    try {
      hataOzeti = metinTemizle(yanit.getContentText(), 200);
    } catch (e2) {
      hataOzeti = '';
    }
    doPostDurumKaydet('[doPost] RED: Firebase HTTP ' + kod + ' | yanit=' + hataOzeti);
    return jsonYanitOlustur({ ok: false, hata: 'Firebase yazma hatasi.', kod: kod });
  }

  aylikOzetiGuncelle(dbUrl, dbAuth, kayit.ay_anahtari, kayit.dugum, kayit.olay_tipi, '', kayit.sonuc);
  doPostDurumKaydet('[doPost] OK: ' + kayit.konu + ' | ' + kayit.dugum + ' | ' + kayit.olay_tipi);
  return jsonYanitOlustur({ ok: true, kayit: kayit });
}

/**
 * Web panel (Apps Script) uzerinden bir olayin sonucunu (GERCEK_ALARM / HATALI_ALARM / TEST)
 * guvenli sekilde gunceller ve ilgili ayin ozet sayaclarini senkronlar.
 */
function kayitSonucunuGuncelle(kayitId, yeniSonuc) {
  var temizId = metinTemizle(kayitId, 80);
  var temizSonuc = metinTemizle(yeniSonuc, 32).toUpperCase();

  if (!/^[A-Za-z0-9_-]{3,80}$/.test(temizId)) {
    return { ok: false, hata: 'Gecersiz kayit kimligi.' };
  }
  if (GECERLI_SONUCLAR.indexOf(temizSonuc) === -1) {
    return { ok: false, hata: 'Gecersiz sonuc etiketi.' };
  }

  var ozellikler = PropertiesService.getScriptProperties();
  var dbUrl = firebaseUrlTemizle(ozellikler.getProperty(OZELLIK_DB_URL) || '');
  var dbAuth = (ozellikler.getProperty(OZELLIK_DB_AUTH) || '').trim();
  if (!dbUrl) {
    return { ok: false, hata: 'FIREBASE_DB_URL tanimli degil.' };
  }

  var kayitUrl = dbUrl + '/olay_gunlugu/' + encodeURIComponent(temizId) + '.json';
  if (dbAuth) {
    kayitUrl += '?auth=' + encodeURIComponent(dbAuth);
  }

  var mevcutKayit;
  try {
    var okuma = UrlFetchApp.fetch(kayitUrl, { method: 'get', muteHttpExceptions: true });
    if (okuma.getResponseCode() < 200 || okuma.getResponseCode() >= 300) {
      return { ok: false, hata: 'Kayit okunamadi.' };
    }
    mevcutKayit = JSON.parse(okuma.getContentText());
  } catch (e1) {
    return { ok: false, hata: 'Kayit okuma hatasi.' };
  }

  if (!mevcutKayit || typeof mevcutKayit !== 'object') {
    return { ok: false, hata: 'Kayit bulunamadi.' };
  }

  var oncekiSonuc = mevcutKayit.sonuc || 'BEKLEMEDE';
  var ayAnahtari = mevcutKayit.ay_anahtari || String(mevcutKayit.oturum_id || '').substring(0, 7);

  try {
    var guncelleme = UrlFetchApp.fetch(kayitUrl, {
      method: 'patch',
      contentType: 'application/json',
      payload: JSON.stringify({ sonuc: temizSonuc, ay_anahtari: ayAnahtari }),
      muteHttpExceptions: true
    });
    if (guncelleme.getResponseCode() < 200 || guncelleme.getResponseCode() >= 300) {
      return { ok: false, hata: 'Kayit guncellenemedi.' };
    }
  } catch (e2) {
    return { ok: false, hata: 'Kayit guncelleme baglanti hatasi.' };
  }

  aylikOzetiGuncelle(dbUrl, dbAuth, ayAnahtari, mevcutKayit.dugum, mevcutKayit.olay_tipi, oncekiSonuc, temizSonuc);
  return { ok: true, id: temizId, oncekiSonuc: oncekiSonuc, sonuc: temizSonuc };
}

/**
 * Tek seferlik kurulum: Firebase Realtime DB adresi, opsiyonel yetki tokeni ve
 * webhook anahtarini kodda tutmadan ScriptProperties icinde saklar.
 */
function firebaseKurulumuYap(dbUrl, authToken) {
  var temizUrl = firebaseUrlTemizle(dbUrl);
  if (!temizUrl) {
    Logger.log('Gecersiz Firebase Realtime DB adresi. Ornek: https://proje-default-rtdb.europe-west1.firebasedatabase.app');
    return;
  }

  var ozellikler = PropertiesService.getScriptProperties();
  ozellikler.setProperty(OZELLIK_DB_URL, temizUrl);

  var temizAuth = metinTemizle(authToken, 512);
  if (temizAuth) {
    ozellikler.setProperty(OZELLIK_DB_AUTH, temizAuth);
  }

  var anahtar = ozellikler.getProperty(OZELLIK_ANAHTAR) || '';
  if (!anahtar.trim()) {
    anahtar = Utilities.getUuid().replace(/-/g, '');
    ozellikler.setProperty(OZELLIK_ANAHTAR, anahtar);
  }

  Logger.log('Firebase Realtime DB kurulumu tamamlandi.');
  Logger.log('FIREBASE_DB_URL: ' + temizUrl);
  Logger.log('FIREBASE_AUTH tanimli mi: ' + (temizAuth || ozellikler.getProperty(OZELLIK_DB_AUTH) ? 'EVET' : 'HAYIR'));
  Logger.log('WEBHOOK_ANAHTARI: ' + anahtar);
  Logger.log('EMQX Webhook URL sonuna ekleyin: ?anahtar=' + anahtar);
}

/**
 * Ornek bir EMQX alarm paketiyle doPost -> Firebase Realtime DB akisini test eder.
 */
function firebaseWebhookTestEt() {
  var ozellikler = PropertiesService.getScriptProperties();
  var anahtar = ozellikler.getProperty(OZELLIK_ANAHTAR) || '';

  if (!anahtar.trim()) {
    Logger.log('Once firebaseKurulumuYap fonksiyonunu calistirin.');
    return;
  }

  var sahteIstek = {
    parameter: { anahtar: anahtar },
    postData: {
      contents: JSON.stringify({
        clientid: 'acildurum_mutfak_01',
        topic: 'acildurum/alarm',
        payload: JSON.stringify({
          cihaz: 'Mutfak',
          olay: 'GAZ_KACAGI',
          detay: 'Test alarmi - Vana kapatildi'
        }),
        timestamp: Date.now()
      })
    }
  };

  var yanit = doPost(sahteIstek);
  Logger.log('Test yaniti: ' + yanit.getContent());
}

/**
 * Aciga cikmis olabilecek WEBHOOK_ANAHTARI degerini yeni rastgele degerle degistirir.
 * Eski anahtar aninda gecersiz olur; yeni deger EMQX SQL kuralina yazilmalidir.
 */
function webhookAnahtariniYenile() {
  var ozellikler = PropertiesService.getScriptProperties();
  var yeniAnahtar = Utilities.getUuid().replace(/-/g, '');
  ozellikler.setProperty(OZELLIK_ANAHTAR, yeniAnahtar);
  Logger.log('Yeni WEBHOOK_ANAHTARI uretildi: ' + yeniAnahtar);
  Logger.log('EMQX SQL SELECT satirindaki anahtar degerini bu yeni anahtarla guncelleyin.');
}

/**
 * Son doPost cagrisinin guvenli tanilama durumunu calisma gunlugune yazdirir.
 */
function sonDoPostDurumunuGor() {
  var sonDurum = PropertiesService.getScriptProperties().getProperty(OZELLIK_SON_DURUM);
  Logger.log(sonDurum || 'Henuz doPost durumu kaydedilmedi.');
}
