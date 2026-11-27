# Tuneline für Android und iOS

Die Handy-Version von [Tuneline](https://github.com/erqf1/tuneline): deine eigene Musik mit Bibliothek, Alben, Interpreten, Playlists, Songtexten und Schlaf-Timer. Sie läuft im Hintergrund und lässt sich vom Sperrbildschirm steuern.

**Website:** [mert.win/tune](https://mert.win/tune)

## Installieren

Unter [Releases](https://github.com/erqf1/tuneline-mobile/releases/latest) gibt es:

- **Android:** `Tuneline-x.y.z.apk` herunterladen und öffnen. Beim ersten Mal fragt Android, ob die Installation aus dieser Quelle erlaubt ist. Updates werden einfach drüber installiert.
- **iPhone / iPad:** `Tuneline-x.y.z.ipa` mit [AltStore](https://altstore.io) oder [Sideloadly](https://sideloadly.io) installieren. Ohne bezahltes Apple-Entwicklerkonto läuft die Signatur nach 7 Tagen ab. AltStore erneuert sie automatisch.

## Musik aufs Handy bringen

- **Vom Handy:** *Mehr → Vom Handy importieren* (MP3, M4A, FLAC, WAV, OGG, Opus).
- **Vom Computer:** In Tuneline auf dem PC *Einstellungen → Handy-Fernbedienung* öffnen und den QR-Code scannen, oder die Adresse in *Mehr → Vom Computer holen* eintragen. Dann lädst du alle neuen Songs, eine Auswahl oder ganze Playlists übers WLAN aufs Handy.

## Selbst bauen

```bash
npm install
npm run build          # bündelt src/ nach www/app.js
npm run dev            # Web-Version unter http://localhost:8790 zum Testen
npx cap sync           # Web-Teil in die nativen Projekte kopieren
npx cap open android   # Android Studio
npx cap open ios       # Xcode (nur macOS)
```

Die GitHub-Action baut bei jedem Tag `v*` die signierte APK und eine unsignierte IPA. Den Android-Schlüssel nimmt sie aus den Secrets `TUNE_KEYSTORE_B64` und `TUNE_KEYSTORE_PASSWORD`.

## Lizenz

[Apache 2.0](LICENSE)
