# Unser Kochbuch – Anleitung

Web-App für Rezepte und Einkaufsliste. Die Rezepte liegen zentral in `rezepte.json` in einem GitHub-Repository. Alle Geräte lesen diese Datei. Geräte mit GitHub-Token können Rezepte direkt in der App anlegen und bearbeiten. Die Änderung wird dann sofort ins Repository geschrieben.

Kosten: keine (GitHub Free + GitHub Pages).

---

## So funktioniert die Synchronisation

```
            ┌──────────────── GitHub-Repository ────────────────┐
            │  index.html · app.js · style.css · rezepte.json   │
            └───────────────┬───────────────────────┬───────────┘
                    lesen   │                       │  lesen + schreiben (Token)
       ┌────────────────────┴───┐          ┌────────┴──────────────────┐
       │ Handy Partner/Familie  │          │ Dein Handy / PC           │
       │ (nur ansehen)          │          │ (anlegen, bearbeiten)     │
       └────────────────────────┘          └───────────────────────────┘
```

- **Rezepte** werden synchronisiert. Das ist der zentrale Bestand.
- **Die Einkaufsliste** liegt auf dem jeweiligen Gerät. Mit „Teilen“ schickst du sie z. B. per WhatsApp an andere.
- **Offline:** Die App merkt sich den letzten Stand und funktioniert auch ohne Internet, z. B. im Supermarkt.
- Wenn zwei Personen gleichzeitig speichern, holt die App vorher den aktuellen Stand und versucht es bei einem Konflikt automatisch noch einmal.

---

## Schritt 1: GitHub-Konto anlegen

1. Auf [github.com](https://github.com) kostenlos registrieren, falls noch nicht geschehen.

## Schritt 2: Repository erstellen

1. Oben rechts auf **+** → **New repository** klicken.
2. Als Namen z. B. `kochbuch` eingeben.
3. **Public** auswählen. GitHub Pages ist im kostenlosen Tarif nur für öffentliche Repositories verfügbar. Die Rezepte sind dann öffentlich einsehbar, der Token aber nicht.
4. Auf **Create repository** klicken.

## Schritt 3: Dateien hochladen

**Variante A: im Browser, am einfachsten**
1. Im neuen Repository auf **uploading an existing file** klicken.
2. Den gesamten Inhalt des entpackten Ordners `kochbuch` hineinziehen, also `index.html`, `app.js`, `style.css`, `sw.js`, `manifest.webmanifest`, `rezepte.json`, `.nojekyll`, `README.md` und den Ordner `icons`.
3. Auf **Commit changes** klicken.

**Variante B: mit VS Code und Git, empfohlen für später**
1. Git installieren: <https://git-scm.com/downloads>.
2. In VS Code den Ordner `kochbuch` öffnen, dann **Terminal → Neues Terminal**:
   ```bash
   git init
   git add .
   git commit -m "Erste Version Kochbuch"
   git branch -M main
   git remote add origin https://github.com/DEIN-NAME/kochbuch.git
   git push -u origin main
   ```
   `DEIN-NAME` durch deinen GitHub-Benutzernamen ersetzen. Beim ersten `push` öffnet sich ein Anmeldefenster.

## Schritt 4: GitHub Pages einschalten

1. Im Repository auf **Settings → Pages** gehen.
2. Unter **Source** „Deploy from a branch“ wählen, als Branch `main` und als Ordner `/ (root)` einstellen, dann **Save**.
3. Nach 1–2 Minuten ist die App erreichbar unter
   `https://DEIN-NAME.github.io/kochbuch/`

## Schritt 5: Token zum Bearbeiten erstellen (nur für Geräte, die bearbeiten sollen)

1. Auf GitHub: Profilbild → **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
2. Einen Namen vergeben, z. B. `Kochbuch Handy`. Als Ablaufdatum ist maximal 1 Jahr möglich, danach erstellst du einfach einen neuen Token.
3. **Repository access:** „Only select repositories“ → `kochbuch`.
4. **Permissions → Repository permissions → Contents:** „Read and write“.
5. Auf **Generate token** klicken und den Token kopieren. Er wird nur einmal angezeigt.
6. In der App auf **Sync** tippen, Benutzername, Repository und Token eintragen und **Speichern & testen** wählen.

Sicherheit: Der Token darf nur dieses eine Repository ändern und wird nur auf dem jeweiligen Gerät gespeichert. Gib ihn nicht weiter. Für jedes Gerät kannst du einen eigenen Token anlegen und ihn bei Verlust des Handys auf GitHub einzeln löschen.

## Schritt 6: Auf dem Smartphone installieren

- **Android (Chrome):** Die Adresse öffnen, dann Menü **⋮** → **App installieren** bzw. **Zum Startbildschirm hinzufügen**.
- **iPhone (Safari):** Die Adresse öffnen, dann **Teilen-Symbol** → **Zum Home-Bildschirm**.

Die App öffnet sich danach im Vollbild ohne Browserleiste.

---

## Rezepte pflegen

**In der App:** Über **Neu** legst du ein Rezept an. Beim Speichern landet es sofort in `rezepte.json` auf GitHub. Andere Geräte sehen es beim nächsten Öffnen der App, mit etwa 1 Minute Verzögerung durch GitHub Pages.

**In VS Code:** Du kannst `rezepte.json` auch direkt bearbeiten, z. B. um viele Rezepte aus dem PDF auf einmal zu übertragen. Hole vorher mit `git pull` den aktuellen Stand, denn die App hat eventuell Änderungen geschrieben. Danach:
```bash
git pull
# rezepte.json bearbeiten
git add rezepte.json
git commit -m "Rezepte ergänzt"
git push
```

### Aufbau eines Rezepts

```json
{
  "id": "kartoffelgratin",
  "titel": "Kartoffelgratin",
  "kategorie": "Aufläufe",
  "tags": ["vegetarisch", "Ofen"],
  "portionen": 4,
  "zeit": 60,
  "zutaten": [
    { "menge": 1, "einheit": "kg", "name": "Kartoffeln", "bereich": "Obst & Gemüse" },
    { "menge": 200, "einheit": "ml", "name": "Sahne", "bereich": "Kühlregal" },
    { "menge": null, "einheit": "", "name": "Salz, Muskat", "bereich": "Gewürze" }
  ],
  "zubereitung": ["Kartoffeln schälen und in Scheiben schneiden.", "…"],
  "notizen": "",
  "quelle": "Kochbuch S. 42"
}
```

- `id`: eindeutig, nur Kleinbuchstaben, Ziffern und Bindestriche. Die App vergibt sie automatisch.
- `menge`: eine Zahl mit **Punkt** als Dezimaltrennzeichen, z. B. `1.5`, oder `null` für „nach Bedarf“.
- `bereich`: steuert die Sortierung der Einkaufsliste. Mögliche Werte: `Obst & Gemüse`, `Kühlregal`, `Fleisch & Fisch`, `Brot & Backwaren`, `Trockenware`, `Konserven`, `Gewürze`, `Vorrat`, `Tiefkühl`, `Getränke`, `Sonstiges`.
- Gleiche Zutaten werden in der Einkaufsliste zusammengerechnet, wenn Name und Einheit übereinstimmen. `g` und `kg` sowie `ml` und `l` werden automatisch umgerechnet. Schreibe Zutaten deshalb immer gleich, z. B. immer „Zwiebel“ und nicht mal „Zwiebeln“.
- Kategorien stehen oben in `"kategorien"`. Ihre Reihenfolge bestimmt die Reihenfolge in der Übersicht.

Tipp: Prüfe die JSON-Datei in VS Code. Fehlende Kommas werden rot unterstrichen.

---

## App-Dateien ändern (Design, Funktionen)

| Datei | Inhalt |
|---|---|
| `index.html` | Grundgerüst und Navigation |
| `style.css` | Farben, Schriften, Layout. Farben stehen oben unter `:root` |
| `app.js` | Gesamte Logik: Ansichten, Filter, Einkaufsliste, GitHub-Anbindung |
| `sw.js` | Offline-Funktion |
| `manifest.webmanifest` | Name und Icon auf dem Startbildschirm |

**Wichtig:** Wenn du `index.html`, `style.css` oder `app.js` änderst, erhöhe in `sw.js` die Versionsnummer, z. B. `kochbuch-v1` → `kochbuch-v2`. Sonst zeigen die Handys noch die alte, zwischengespeicherte Version. Nach dem Hochladen die App zweimal öffnen.

### Lokal testen in VS Code

Die App braucht einen kleinen lokalen Webserver, ein Doppelklick auf `index.html` reicht nicht.
1. In VS Code die Erweiterung **Live Server** (von Ritwick Dey) installieren.
2. Rechtsklick auf `index.html` → **Open with Live Server**.

---

## Häufige Probleme

| Problem | Lösung |
|---|---|
| „Repository oder Datei nicht gefunden (404)“ | Schreibweise von Benutzername und Repository prüfen. Der Token muss Zugriff auf genau dieses Repository haben. |
| „Keine Schreibrechte (403)“ | Beim Token unter Permissions „Contents: Read and write“ setzen. |
| Neues Rezept erscheint auf anderem Handy nicht | GitHub Pages braucht ca. 1 Minute. Danach die App schließen und neu öffnen oder unter Sync auf „Neu laden“ tippen. |
| Design-Änderung kommt nicht an | Versionsnummer in `sw.js` erhöhen und die App zweimal öffnen. |
| `git push` wird abgelehnt | Erst `git pull`, dann erneut `git push`. Die App hat zwischendurch selbst gespeichert. |
