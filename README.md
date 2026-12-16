# SchwordtQuiz

En webbapp som läser QR-koden på ett spelkort och spelar låten via Spotify, **utan att Spotifyappen öppnas**.
Ingen ser alltså artist eller titel. Appen fungerar på iPhone, Android och dator och kan läggas på hemskärmen som en vanlig app.

## Så fungerar det

1. Du trycker på **Spela låt** och kameran startar.
2. Appen läser QR-koden (`https://open.spotify.com/track/…`).
3. Appen ber via Spotify Web API (Spotify Connect) din Spotify-enhet att spela låten. Enheten kan vara telefonens Spotify-app i bakgrunden, en dator eller en högtalare.
4. I SchwordtQuiz syns bara en animation och en tidräknare, aldrig vad som spelas.

## Krav

- **Spotify Premium** (Spotify tillåter inte styrning av uppspelning med gratiskonton).
- Appen måste ligga på en **https-adress** eftersom kameran och Spotify-inloggningen kräver det. GitHub Pages är gratis och fungerar bra.

## Engångsinstallation (ca 10 min)

### 1. Lägg ut appen på webben (GitHub Pages)
1. Skapa ett nytt publikt repo på github.com, t.ex. `schwordtquiz`.
2. Ladda upp alla filer i den här mappen.
3. Gå till *Settings → Pages* och välj *Deploy from branch → main → / (root)*.
4. Efter en minut finns appen på `https://<ditt-användarnamn>.github.io/schwordtquiz/`.

### 2. Skapa en Spotify-app (för att få ett Client ID)
1. Logga in på <https://developer.spotify.com/dashboard> med ditt Spotify-konto.
2. Klicka på **Create app**.
   - App name: `SchwordtQuiz`
   - Redirect URI: `https://<ditt-användarnamn>.github.io/schwordtquiz/` (exakt samma adress, med `/` på slutet)
   - Kryssa i **Web API** och **Web Playback SDK**.
3. Spara och kopiera **Client ID**.
4. Ska andra Spotify-konton än ditt eget använda appen lägger du in deras e-postadresser under *User Management*. Spotify-appar i utvecklingsläge är begränsade till ett fåtal användare.

### 3. Koppla ihop
1. Öppna appens adress i Safari eller Chrome på telefonen.
2. Tryck på ⚙︎. Client ID `8f442eb53d884a2e85093434bb205b57` är redan ifyllt. Kontrollera att Redirect URI som visas stämmer med den du angav hos Spotify.
3. Tryck på **Logga in med Spotify** och godkänn.
4. **Lägg till på hemskärmen**: i Safari via Dela → *Lägg till på hemskärmen*, i Chrome via menyn → *Installera app*.

## Inför varje spel (Sonos via iPhone och AirPlay)

Sonos-högtalare kan inte styras av andra appar via Spotify. Därför spelar SchwordtQuiz på iPhonen, och iPhonen skickar ljudet till Sonos med AirPlay.

1. Öppna **Kontrollcenter**, tryck på **AirPlay-ikonen** i ljudrutan och välj Sonos-rummet, till exempel Kitchen. Flera rum går bra.
2. Öppna **Spotify** och välj **Denna iPhone** under Connect. Starta valfri låt, pausa den och växla sedan till SchwordtQuiz.
3. Under ⚙︎ → *Var ska musiken spelas?* väljer du **iPhone**. Då behöver du inte välja enhet vid varje låt.
4. Spela!

Vanliga Spotify Connect-enheter (datorer, tv-apparater och andra högtalare än Sonos) kan SchwordtQuiz styra direkt. Låt i så fall valet under ⚙︎ stå på *Samma som vald i Spotify Connect*.

## Ändra reglerna

Reglerna som visas under **Regler** i appen ligger i filen [`regler.md`](regler.md).

1. Gå till https://github.com/8bbb694z4b-code/schwordtquiz/blob/main/regler.md och logga in.
2. Klicka på pennan (**Edit this file**). Det går även från mobilen.
3. Ändra texten. Högst upp i filen står hur rubriker, listor och fet stil skrivs.
4. Klicka på **Commit changes…** och sedan **Commit changes** igen.

Efter några minuter visar appen de nya reglerna. Öppna Regler igen för att se dem.

## Tips och felsökning

| Problem | Lösning |
|---|---|
| Sonos-högtalaren syns inte i appen | Sonos kan inte styras av andra appar. Välj iPhone och använd AirPlay till Sonos. |
| Ljudet hörs i iPhonen i stället för Sonos | AirPlay har kopplats bort. Välj Sonos-rummet igen i Kontrollcenter. |
| "Hittar ingen Spotify-enhet" | Öppna Spotify på enheten, spela och pausa en låt och försök igen. iPhone stänger av Spotify i bakgrunden efter en stund. |
| Låtnamnet syns på låsskärmen | Spotify visar alltid vad som spelas där. Håll SchwordtQuiz öppen, lägg telefonen med skärmen nedåt eller spela på en högtalare/dator. |
| "Premium krävs" / 403 | Kontot saknar Premium eller har inte lagts in under *User Management* i Spotify-appen. |
| Kameran startar inte | Tillåt kameraåtkomst för webbplatsen i telefonens inställningar. |
| `INVALID_CLIENT: Invalid redirect URI` | Redirect URI hos Spotify måste vara exakt samma som den som visas under ⚙︎. |

På en dator kan webbläsaren själv bli en Spotify-enhet ("SchwordtQuiz (den här datorn)"). Då behövs ingen Spotifyapp där.

## Testa lokalt på datorn

```bash
python3 -m http.server 8000 --bind 127.0.0.1
```

Öppna `http://127.0.0.1:8000/` och lägg till `http://127.0.0.1:8000/` som extra Redirect URI hos Spotify.

## Filer

| Fil | Innehåll |
|---|---|
| `index.html` | Skärmarna: start, skanna, spelar, regler och inställningar |
| `regler.md` | Texten som visas under Regler |
| `app.js` | QR-läsning, Spotify-inloggning (PKCE) och uppspelning |
| `style.css` | Utseende i samma färger som spelkorten |
| `manifest.webmanifest`, `sw.js`, `icon*` | Gör att appen kan installeras på hemskärmen |
