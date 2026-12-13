# CryptoPilot – Kripto Yatırım Takip (MVP)

Telefona kurulabilen (PWA) Türkçe kripto portföy takip uygulaması. Sunucu gerektirmez; veriler yalnızca cihazda saklanır.

## Yayınlama (GitHub Pages)
1. GitHub'da `cryptopilot` adlı yeni bir depo aç.
2. Bu klasördeki tüm dosyaları depoya yükle (Add file → Upload files).
3. Settings → Pages → Branch: `main` / root → Save.
4. Telefonda Chrome ile `https://KULLANICI.github.io/cryptopilot/` adresini aç → menü → **Ana ekrana ekle**.

## Dosyalar
- `index.html` – uygulama kabuğu
- `styles.css` – premium koyu tema
- `core.js` – hesaplama çekirdeği (ortalama maliyet, K/Z, nakit, 60 ay plan, senaryo, volatilite, uyarılar)
- `app.js` – ekranlar, CoinGecko API katmanı, grafikler, formlar, rapor/yedek
- `xlsx.js` – kütüphanesiz Excel (.xlsx) üretici
- `sw.js`, `manifest.webmanifest`, `icon-*.png` – çevrimdışı çalışma ve ana ekran kurulumu

## Hesaplama kuralları
- Ağırlıklı ortalama maliyet; alış komisyonu maliyete eklenir, satış komisyonu gelirden düşülür.
- Satışta, satılan miktar × ortalama maliyet pozisyondan düşülür; fark gerçekleşmiş K/Z'dir.
- Nakit rezervi = katkılar − alışlar(+komisyon) + satışlar(−komisyon).
