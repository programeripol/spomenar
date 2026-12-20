# Spomenar

Besplatna web aplikacija koja pomaže srediti fotke, videe i datoteke.

**Pravila koja se ne mijenjaju**
- Aplikacija nikad ne briše, ne premješta i ne mijenja originalne datoteke.
- Mapu otvara samo za čitanje (`showDirectoryPicker({ mode: 'read' })`).
- Sve radi u pregledniku na računalu. Datoteke se nikamo ne šalju.

## Što radi (verzija 0.1)
1. Skenira odabranu mapu (uključujući podmape).
2. Određuje datum snimanja: EXIF, pa datum iz imena, pa datum izmjene.
3. Nalazi duplikate po sadržaju (SHA-256), ne po imenu. Za datoteke veće od 256 MB uspoređuje uzorak (početak, sredina, kraj) i označava ih kao "vjerojatni".
4. Predlaže plan: ista mapa, novo ime `staroime_dd-mm-gggg.ext` (npr. `Tori_28-10-2022.jpg`), bez vremena, samo kad je poznat datum snimanja. Duplikati se označe i ne diraju.
5. Plan se može preuzeti kao CSV.

## Pokretanje
Treba Chrome ili Edge na računalu (zbog odabira mape). Otvori `index.html` preko `https` (GitHub Pages) ili lokalno:

```
python3 -m http.server 8000
```

pa u pregledniku `http://localhost:8000`.

## Testovi
```
node tests/core.test.js
```
Za testove EXIF datuma proslijedi mapu s primjerima: `node tests/core.test.js putanja/do/jpg-primjera`.

## Plan
- [ ] Kopiranje u novu, sređenu mapu (originali ostaju, mapa "Za brisanje" umjesto brisanja)
- [ ] Spajanje na Google Drive (prijava Google računom)
- [ ] Način rada za album: odabir fotki za tisak, PDF fotoknjiga
- [ ] Preimenovanje po događajima

## Licenca
Još nije odabrana.


## Izgled

Scrapbook stil (papir, trake, tratinčica, lavanda). Ilustracije u `img/` izrezane su iz slika koje je autorica sama izradila. Fontovi (Baloo 2, Caveat, Nunito, SIL OFL 1.1) poslužuju se iz `fonts/`.

## Preimenovanje

Na kartici Plan označiš datoteke (ili "sve"), po želji upišeš vlastito ime, pa "Preimenuj označene". Prije izvršenja je pregled, preglednik traži dopuštenje za pisanje, koristi se samo `move()` (ništa se ne briše), a zadnje preimenovanje može se poništiti. Skeniranje i dalje otvara mapu samo za čitanje.

### Kopiranje između mapa
U usporedbi dvije mape ('Samo u A' / 'Samo u B') gumb kopira te datoteke u drugu mapu. Samo stvara nove datoteke: ništa se ne briše, ne prepisuje i izvor ostaje netaknut (ako ime već postoji, novoj se doda _2). Preglednik prije toga traži dopuštenje za pisanje.

Datoteke čije su ime samo brojevi (npr. `10.png`) dobivaju prijedlog `ImeMape_10.png`, a ako se zna datum snimanja i `ImeMape_10_28-10-2022.png`.

## Kanta

U Fotografijama gumb s kvačicom uključuje označavanje (pojedine fotke ili "Označi sve"). "U kantu" ništa ne briše zauvijek: datoteke se prebacuju u mapu `_Spomenar_kanta` unutar odabrane mape, uz isti raspored podmapa. U izborniku Kanta ih se vraća na staro mjesto. Pravu kantu operacijskog sustava preglednik ne može koristiti. Trajno brisanje radi korisnik sam, u Exploreru.
