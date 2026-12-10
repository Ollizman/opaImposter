// Paste this into Extensions → Apps Script on the imposter_scores spreadsheet.
// In Project settings, show the appsscript.json manifest and set oauthScopes to only:
// https://www.googleapis.com/auth/spreadsheets.currentonly
// That grants this script the one spreadsheet it is opened from, not every sheet in Drive.
// Deploy → New deployment → Web app.
// Execute as: Me
// Who has access: Anyone
// Copy the URL that ends in /exec into the game.

var SHEET_NAME = 'Scores';

function sheet_() {
  var ss = SpreadsheetApp.getActive();
  var sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAME);
  }
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(['roundId', 'at', 'result', 'name', 'points']);
  }
  return sheet;
}

function doGet(e) {
  var what = e && e.parameter && e.parameter.what;
  if (what === 'words') return json_(readWords_());
  return json_(readBoard_());
}

// Tabs named words_yleinen, words_geometria, and so on.
// Column A is the hint. Columns B, C, D, and any further columns on that row are the words.
function readWords_() {
  var sheets = SpreadsheetApp.getActive().getSheets();
  var packs = [];
  for (var s = 0; s < sheets.length; s++) {
    var name = String(sheets[s].getName() || '');
    if (name.indexOf('words_') !== 0) continue;
    var label = name.substring('words_'.length).replace(/_/g, ' ').trim();
    if (!label) label = name;
    var values = sheets[s].getDataRange().getValues();
    var categories = [];
    var start = 0;
    if (values.length) {
      var head = String(values[0][0] || '').trim().toLowerCase();
      if (head === 'hint' || head === 'vihje') start = 1;
    }
    for (var r = start; r < values.length; r++) {
      var hint = String(values[r][0] || '').trim();
      if (!hint) continue;
      var words = [];
      for (var c = 1; c < values[r].length; c++) {
        var word = String(values[r][c] || '').trim();
        if (word) words.push(word);
      }
      if (words.length) categories.push({ hint: hint, words: words });
    }
    if (categories.length) packs.push({ id: name, label: label, categories: categories });
  }
  return { packs: packs };
}

function doPost(e) {
  var body = JSON.parse(e.postData.contents);
  if (body.clear) {
    var clearing = sheet_();
    if (clearing.getLastRow() > 1) {
      clearing.getRange(2, 1, clearing.getLastRow() - 1, 5).clearContent();
    }
    return json_({ ok: true });
  }
  var id = String(body.id || '');
  if (!id) return json_({ ok: false });
  var existing = sheet_().getDataRange().getValues();
  for (var i = 1; i < existing.length; i++) {
    if (String(existing[i][0]) === id) return json_({ ok: true, duplicate: true });
  }
  var result = body.imposterWon ? 'away' : 'caught';
  var at = body.at || new Date().toISOString();
  var scores = Array.isArray(body.scores) ? body.scores : [];
  scores.forEach(function (score) {
    sheet_().appendRow([id, at, result, String(score.name || ''), Number(score.points) || 0]);
  });
  return json_({ ok: true });
}

function readBoard_() {
  var values = sheet_().getDataRange().getValues();
  var rounds = {};
  var order = [];
  var players = {};
  for (var i = 1; i < values.length; i++) {
    var id = String(values[i][0] || '');
    var name = String(values[i][3] || '');
    if (!id || !name) continue;
    var at = values[i][1];
    if (!rounds[id]) {
      rounds[id] = {
        id: id,
        at: at instanceof Date ? at.toISOString() : String(at),
        imposterWon: String(values[i][2] || '') === 'away',
        scores: [],
      };
      order.push(id);
    }
    var points = Math.round((Number(values[i][4]) || 0) * 10) / 10;
    rounds[id].scores.push({ name: name, points: points });
    var key = name.toLowerCase();
    if (!players[key]) players[key] = { name: name, points: 0 };
    players[key].name = name;
    players[key].points = Math.round((players[key].points + points) * 10) / 10;
  }
  return {
    players: players,
    history: order.map(function (roundId) { return rounds[roundId]; }).reverse().slice(0, 30),
  };
}

function json_(data) {
  return ContentService
    .createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}

// Valitse tämä funktio ja paina Suorita kerran. Se luo välilehdet words_yleinen ja words_maantiede.
function luoSanat() {
  var ss = SpreadsheetApp.getActive();
  Object.keys(SANAPAKETIT).forEach(function (name) {
    var rows = SANAPAKETIT[name];
    var sheet = ss.getSheetByName(name);
    if (!sheet) sheet = ss.insertSheet(name);
    sheet.clear();
    sheet.getRange(1, 1, rows.length, 8).setValues(rows);
  });
}

var SANAPAKETIT = {
  words_yleinen: [
    ["Liha", "Nauta", "Sika", "Kana", "Lammas", "Poro", "Hirvi", "Kalkkuna"],
    ["Maitotuote", "Juusto", "Voi", "Kerma", "Piimä", "Raejuusto", "Viili", "Jogurtti"],
    ["Marja", "Mustikka", "Puolukka", "Vadelma", "Mansikka", "Lakka", "Herukka", "Karpalo"],
    ["Pähkinä", "Hasselpähkinä", "Manteli", "Saksanpähkinä", "Cashew", "Maapähkinä", "Pekaanipähkinä", "Pistaasi"],
    ["Keitto", "Hernekeitto", "Lohikeitto", "Borssi", "Minestrone", "Kanakeitto", "Sienikeitto", "Kalakeitto"],
    ["Kastike", "Ketsuppi", "Sinappi", "Majoneesi", "Soijakastike", "Bearnaise", "Kermakastike", "Hunajamarinadi"],
    ["Pikaruoka", "Hampurilainen", "Pizza", "Hodari", "Ranskalaiset", "Kebab", "Nakit", "Taco"],
    ["Ruokailuväline", "Haarukka", "Veitsi", "Lusikka", "Syömäpuikot", "Kauha", "Paistinlasta", "Pihdit"],
    ["Kodinkone", "Pesukone", "Astianpesukone", "Imuri", "Mikroaaltouuni", "Leivänpaahdin", "Silitysrauta", "Kahvinkeitin"],
    ["Valaisin", "Kattolamppu", "Pöytälamppu", "Jalkalamppu", "Kynttilä", "Taskulamppu", "Lyhty", "Valosarja"],
    ["Tekstiili", "Puuvilla", "Pellava", "Villa", "Silkki", "Denim", "Fleece", "Sametti"],
    ["Koru", "Sormus", "Kaulakoru", "Korvakoru", "Rannekoru", "Rintaneula", "Nilkkakoru", "Tiara"],
    ["Hiustyyli", "Letti", "Nutura", "Poninhäntä", "Polkkatukka", "Afro", "Kalju", "Irokeesi"],
    ["Kosmetiikka", "Huulipuna", "Ripsiväri", "Puuteri", "Rajauskynä", "Poskipuna", "Luomiväri", "Huulikiilto"],
    ["Haju", "Kahvi", "Savu", "Bensiini", "Vanilja", "Meri", "Kaneli", "Mänty"],
    ["Ääni", "Kilinä", "Jyrinä", "Nauru", "Kuiskaus", "Sireeni", "Soitto", "Laulu"],
    ["Liike", "Kävely", "Juoksu", "Hyppy", "Ryömintä", "Uinti", "Pyöräily", "Hiipiminen"],
    ["Taivaankappale", "Aurinko", "Kuu", "Tähti", "Planeetta", "Komeetta", "Meteori", "Satelliitti"],
    ["Vuorokaudenaika", "Aamu", "Päivä", "Ilta", "Yö", "Aamuyö", "Iltapäivä", "Keskiyö"],
    ["Viikonpäivä", "Maanantai", "Tiistai", "Keskiviikko", "Torstai", "Perjantai", "Lauantai", "Sunnuntai"],
    ["Kuukausi", "Tammikuu", "Maaliskuu", "Toukokuu", "Heinäkuu", "Syyskuu", "Marraskuu", "Joulukuu"],
    ["Perheenjäsen", "Äiti", "Isä", "Sisko", "Veli", "Isoäiti", "Isoisä", "Serkku"],
    ["Harrastus", "Kalastus", "Valokuvaus", "Neulonta", "Retkeily", "Piirtäminen", "Puutarhanhoito", "Laulaminen"],
    ["Käsityö", "Virkkaaminen", "Ompelu", "Puunveisto", "Keramiikka", "Kirjonta", "Makramee", "Kudonta"],
    ["Tanssi", "Valssi", "Tango", "Humppa", "Salsa", "Baletti", "Breikki", "Jenkka"],
    ["Elokuvalaji", "Komedia", "Kauhu", "Draama", "Toiminta", "Dokumentti", "Animaatio", "Jännitys"],
    ["Televisio-ohjelma", "Uutiset", "Visailu", "Saippuasarja", "Urheilulähetys", "Lastenohjelma", "Keskusteluohjelma", "Sääennuste"],
    ["Puhelin", "Näyttö", "Kuuloke", "Laturi", "Kotelo", "Viesti", "Soitto", "Kamera"],
    ["Tietokone", "Näppäimistö", "Hiiri", "Näyttö", "Kaiutin", "Muistitikku", "Tulostin", "Webkamera"],
    ["Satuhahmo", "Prinssi", "Prinsessa", "Lohikäärme", "Noita", "Peikko", "Jättiläinen", "Keiju"],
    ["Satukirja", "Tuhkimo", "Punahilkka", "Lumikki", "Pinocchio", "Aladdin", "Peter Pan", "Rölli"],
    ["Sarjakuva", "Aku Ankka", "Mikki Hiiri", "Asterix", "Tintti", "Tenavat", "Lassi ja Leevi", "Muumipeikko"],
    ["Ajoneuvon osa", "Ratti", "Rengas", "Jarru", "Moottori", "Istuin", "Peili", "Ajovalo"],
    ["Tie", "Suora", "Mutka", "Risteys", "Silta", "Tunneli", "Kiertoliittymä", "Suojatie"],
    ["Liikennemerkki", "Stop", "Väistämisvelvollisuus", "Nopeusrajoitus", "Suojatie", "Ohituskielto", "Pysäköintikielto", "Kielletty ajosuunta"],
    ["Rakennusaine", "Puu", "Tiili", "Betoni", "Lasi", "Teräs", "Kivi", "Hirsi"],
    ["Metalli", "Kulta", "Hopea", "Kupari", "Rauta", "Alumiini", "Tina", "Sinkki"],
    ["Kangas", "Farkku", "Neulos", "Pitsi", "Flanelli", "Satiini", "Verkkokangas", "Huopa"],
    ["Paperituote", "Sanomalehti", "Kirjekuori", "Kartonki", "Servietti", "Muistilappu", "Piirustus", "Vihko"],
    ["Säilyke", "Herne", "Maissi", "Tonnikala", "Ananas", "Persikka", "Papu", "Tomaattimurska"],
    ["Jäätelömaku", "Vanilja", "Suklaa", "Mansikka", "Lakritsi", "Pähkinä", "Meloni", "Salmiakki"],
    ["Kahvilaji", "Suodatinkahvi", "Espresso", "Cappuccino", "Latte", "Mokka", "Pannukahvi", "Kylmäkahvi"],
    ["Leipomo", "Pulla", "Viineri", "Munkki", "Ranskanleipä", "Focaccia", "Croissant", "Ruissämpylä"],
    ["Eläintarha", "Leijona", "Tiikeri", "Elefantti", "Kirahvi", "Seepra", "Pingviini", "Apina"],
    ["Maatila", "Navetta", "Aitta", "Traktori", "Pelto", "Kana", "Heinä", "Kaivo"],
    ["Leikkipuisto", "Keinu", "Liukumäki", "Hiekkalaatikko", "Kiipeilyteline", "Karuselli", "Jousikeinu", "Kiipeilyverkko"],
    ["Kirpputori", "Hylly", "Hintalappu", "Lamppu", "Takki", "Lautanen", "Levy", "Peili"],
    ["Posti", "Kirje", "Paketti", "Postimerkki", "Postilaatikko", "Postinkantaja", "Kortti", "Lähetys"],
    ["Pankki", "Tili", "Kortti", "Käteinen", "Laina", "Kuitti", "Kassa", "Holvi"],
    ["Elokuvateatteri", "Lippu", "Istuin", "Valkokangas", "Popcorn", "Esirippu", "Rivi", "Traileri"]
  ],
  words_maantiede: [
    ["Suomen järvikaupunki", "Tampere", "Jyväskylä", "Kuopio", "Mikkeli", "Savonlinna", "Lappeenranta", "Joensuu"],
    ["Suomen satamakaupunki", "Hanko", "Kotka", "Rauma", "Naantali", "Kemi", "Kokkola", "Uusikaupunki"],
    ["Suomen historiallinen kaupunki", "Porvoo", "Rauma", "Naantali", "Kristiinankaupunki", "Hamina", "Loviisa", "Tammisaari"],
    ["Suomen yliopistokaupunki", "Helsinki", "Turku", "Tampere", "Oulu", "Jyväskylä", "Kuopio", "Vaasa"],
    ["Maakuntakeskus", "Hämeenlinna", "Mikkeli", "Seinäjoki", "Joensuu", "Rovaniemi", "Maarianhamina", "Kajaani"],
    ["Lapin tunturi", "Ylläs", "Levi", "Pallas", "Saana", "Ruka", "Pyhä", "Olos"],
    ["Suomen kansallispuisto", "Repovesi", "Liesjärvi", "Seitseminen", "Kurjenrahka", "Patvinsuo", "Tiilikkajärvi", "Riisitunturi"],
    ["Suomen ulkosaari", "Utö", "Örö", "Jurmo", "Kökar", "Sottunga", "Kumlinge", "Vårdö"],
    ["Euroopan joki", "Tonava", "Rein", "Seine", "Loire", "Tejo", "Po", "Elbe"],
    ["Aasian joki", "Jangtse", "Keltainenjoki", "Mekong", "Ganges", "Indus", "Ob", "Jenisei"],
    ["Afrikan joki", "Niili", "Kongo", "Niger", "Zambezi", "Oranje", "Limpopo", "Senegal"],
    ["Amerikan joki", "Amazon", "Mississippi", "Paraná", "Yukon", "Colorado", "Orinoco", "Mackenzie"],
    ["Euroopan vuori", "Mont Blanc", "Matterhorn", "Grossglockner", "Zugspitze", "Olympos", "Ben Nevis", "Kebnekaise"],
    ["Suomen huippu", "Halti", "Ridnitšohkka", "Kovddoskaisi", "Taivaskero", "Sokosti", "Urtasvaara", "Lovttsoaivi"],
    ["Maailman saari", "Grönlanti", "Uusi-Guinea", "Borneo", "Madagaskar", "Honshu", "Sumatra", "Baffininsaari"],
    ["Välimeren saari", "Sisilia", "Sardinia", "Kreeta", "Kypros", "Korsika", "Mallorca", "Rhodos"],
    ["Karibian saari", "Kuuba", "Jamaika", "Hispaniola", "Puerto Rico", "Barbados", "Aruba", "Trinidad"],
    ["Itämeren saari", "Gotlanti", "Öölanti", "Saarenmaa", "Hiidenmaa", "Ahvenanmaa", "Bornholm", "Hailuoto"],
    ["Euroopan pääkaupunki", "Lissabon", "Ateena", "Varsova", "Praha", "Budapest", "Dublin", "Bryssel"],
    ["Aasian pääkaupunki", "Tokio", "Peking", "Soul", "Delhi", "Bangkok", "Hanoi", "Jakarta"],
    ["Afrikan pääkaupunki", "Kairo", "Nairobi", "Rabat", "Abuja", "Pretoria", "Accra", "Tunis"],
    ["Etelä-Amerikan pääkaupunki", "Brasília", "Buenos Aires", "Santiago", "Lima", "Bogotá", "Montevideo", "La Paz"],
    ["Saksan kaupunki", "Berliini", "München", "Hampuri", "Köln", "Frankfurt", "Stuttgart", "Dresden"],
    ["Ranskan kaupunki", "Pariisi", "Lyon", "Marseille", "Toulouse", "Nizza", "Bordeaux", "Strasbourg"],
    ["Italian kaupunki", "Rooma", "Milano", "Napoli", "Torino", "Firenze", "Venetsia", "Bologna"],
    ["Espanjan kaupunki", "Madrid", "Barcelona", "Valencia", "Sevilla", "Bilbao", "Malaga", "Granada"],
    ["Britannian kaupunki", "Lontoo", "Manchester", "Edinburgh", "Glasgow", "Liverpool", "Birmingham", "Cardiff"],
    ["Venäjän kaupunki", "Moskova", "Pietari", "Kazan", "Novosibirsk", "Murmansk", "Vladivostok", "Sotši"],
    ["Yhdysvaltain kaupunki", "New York", "Los Angeles", "Chicago", "Houston", "Miami", "Seattle", "Boston"],
    ["Kanadan kaupunki", "Toronto", "Montreal", "Vancouver", "Ottawa", "Calgary", "Quebec", "Winnipeg"],
    ["Kiinan kaupunki", "Peking", "Shanghai", "Kanton", "Shenzhen", "Chengdu", "Xi'an", "Hongkong"],
    ["Japanin kaupunki", "Tokio", "Osaka", "Kioto", "Hiroshima", "Sapporo", "Nagasaki", "Yokohama"],
    ["Intian kaupunki", "Delhi", "Mumbai", "Kolkata", "Chennai", "Bengaluru", "Jaipur", "Varanasi"],
    ["Australian kaupunki", "Sydney", "Melbourne", "Brisbane", "Perth", "Adelaide", "Canberra", "Hobart"],
    ["Brasilian kaupunki", "Brasília", "São Paulo", "Rio de Janeiro", "Salvador", "Fortaleza", "Manaus", "Recife"],
    ["Norjan kaupunki", "Oslo", "Bergen", "Trondheim", "Tromssa", "Stavanger", "Bodø", "Ålesund"],
    ["Ruotsin kaupunki", "Tukholma", "Göteborg", "Malmö", "Uppsala", "Uumaja", "Luulaja", "Visby"],
    ["Viron kaupunki", "Tallinna", "Tartto", "Pärnu", "Narva", "Haapsalu", "Kuressaare", "Viljandi"],
    ["Alppien kaupunki", "Innsbruck", "Grenoble", "Chamonix", "Zermatt", "Interlaken", "Salzburg", "Cortina"],
    ["Aavikon kaupunki", "Kairo", "Dubai", "Marrakech", "Las Vegas", "Phoenix", "Alice Springs", "Timbuktu"],
    ["Tulivuorisaari", "Islanti", "Havaiji", "Sisilia", "Jaava", "Santorini", "Réunion", "Azorit"],
    ["Kanjoni", "Grand Canyon", "Fish River Canyon", "Colca", "Samaria", "Vikos", "Tara", "Verdon"],
    ["Suomen linna", "Suomenlinna", "Olavinlinna", "Hämeen linna", "Turun linna", "Raasepori", "Kastelholma", "Käkisalmi"],
    ["Suomen maailmanperintö", "Suomenlinna", "Vanha Rauma", "Petäjävesi", "Verla", "Sammallahdenmäki", "Struven ketju", "Merenkurkku"],
    ["Jäämeren satama", "Murmansk", "Kirkkoniemi", "Hammerfest", "Tromssa", "Longyearbyen", "Nuuk", "Arkangeli"],
    ["Päiväntasaajan maa", "Ecuador", "Kenia", "Indonesia", "Brasilia", "Kongo", "Uganda", "Gabon"],
    ["Euroopan pieni valtio", "Andorra", "Monaco", "Liechtenstein", "San Marino", "Vatikaani", "Malta", "Luxemburg"],
    ["Tyynenmeren saarivaltio", "Fidži", "Samoa", "Tonga", "Vanuatu", "Palau", "Nauru", "Tuvalu"],
    ["Suomen rajanylityspaikka", "Tornio", "Raja-Jooseppi", "Nuijamaa", "Vaalimaa", "Niirala", "Vartius", "Kilpisjärvi"],
    ["Maailmanosa", "Eurooppa", "Aasia", "Afrikka", "Pohjois-Amerikka", "Etelä-Amerikka", "Australia", "Etelämanner"]
  ]
};
