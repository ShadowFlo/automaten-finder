# Automaten Finder

Web-App ohne Installation und ohne Build-Schritt. Den ganzen Ordner auf einen Webspace mit HTTPS legen, `index.html` ist die Startseite.
Per Doppelklick auf die Datei funktioniert sie nicht richtig, weil Standort und Kartenbilder eine echte Webadresse brauchen.

- Vor der Veröffentlichung oben in `app.js` Impressum und Datenschutzkontakt eintragen.
- Automaten kommen live aus OpenStreetMap (Overpass), Adressen und Suche aus Nominatim.
- Einträge und „Geht nicht“-Angaben teilt die App über eine Supabase-Datenbank, sobald `dbUrl` und `dbKey` in `app.js` gesetzt sind. Das Schema steht in `db/schema.sql`, danach `db/002_einladungscode.sql` und `db/003_details.sql` ausführen. Das zweite Skript zeigt am Ende den Einladungscode an, das dritte ergänzt Marken, Preise, Fotos, genauere Meldungen und Bestätigungen. Ohne die Angaben bleiben sie im Browser des jeweiligen Geräts.
- Darkmode und Farbe stehen in `look.js` und gelten pro Gerät.
- Die öffentlichen OpenStreetMap-Dienste sind für kleine Nutzerzahlen gedacht. Bei vielen Nutzern einen eigenen Kartenanbieter in `CONFIG` eintragen.
