import { readFileSync, readdirSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/** Turkish product text speaks to the reader as "siz" . */

const PRONOUNS = ["sen", "seni", "sana", "senin", "sende", "senden", "kendin", "kendine", "kendini", "kendinden"];

/** Second person singular verb and condition endings. */
const ENDINGS = /(yorsun|abilirsin|ebilirsin|m[ae]zsin|ys[ae]n|[ıiuü]rs[ae]n|[ae]rs[ae]n|m[ae]zs[ae]n|m[ae]d[ıi]n)$/;

/** Words the product used to address one person with, which have no other reading in its texts. */
const WORDS = `aboneliklerinden aboneliklerine aboneliklerini abonesin adresin adımların akışına alabilirsin almaların almalarından alman altyapında alırsın anahtarların anahtarlarında anahtarlarınla anlattığın anlatırsın aramanla arkadaşınla ayarla açabilirsin açtığın açışında bahset bas bastığında bağlantını bağlayabilirsin bağlıyorsan başla başlatamazsın başlattıysan başlattığın başlayasın bekle belgelerine bilgilendirileceğini bilgilerini bilgisayarlarının bilgisayarındaki bilgisayarındakiyle bilgisayarından bilgisayarının bul bununla bütçen bütçenden cevabın cevabını cevabının demeden denediysen denediğini deneyebilirsin deneyini dersen devret değilsin değişebilir değiştirebilirsin dokun donanımında dondur düzelt düzenle edebilirsin edeceğini ediyorsun ekibinde eklediğin ekleyebilirsin engellediğin faturanı fikrini filtrelerini geldin gidecek girdiğin gördün gördüğün göreceksin göremediğin görseller güncelle güvendiğin harmanla hatırladın hatırlamak hatırlayabilir hazırsın hesabın hesabını ihtiyacın ihtiyacına imzalamanı imzan incelemeni incelersin inceleyebilirsin indir istedin istediğin istediğini istemediysen istersen isteyebilirsin istiyorsun izleyebileceğin işini kanallarını kapatabilirsin kararın kararınla kararını kararının kaybedersen kaydettiğin kaydolmadıysan kaydır kendin kendinden kimliğin kitleni kodların koltuğun kopyala koydun kutunu listendeyse mesajların misin modelinle modellerin modellerine modellerini modellerinle nişini okuyabilirsin olduğun onayladın onayladıysan onayladığından onaylarsan onaylarsın onaylarını onayını otomasyonların otomasyonlarını otomasyonunun oturumlarından parolanı paylaşma postanı reddedebilirsin reddedersen reddettin saatinle sakla sakladığın sana sayabilirsin sağlayıcın sağlayıcına sektörün sen senden seni senin sesler seçeneğin seçimin seçtiğin seçtiğinde silebilirsin sohbetinden sonlandırabilirsin soruların söyleyebilirsin sözlerinle sıfırlayabilirsin sınırın takımın tanımla tarayıcında tekrarla telefonunda telefonundaki telefonunu temizle tercihin tercihini tercihlerini terminalinde tıkla ulaştın uygulamaların uygulaman uygulamandaki uygulamanı verdin verdiğin verdiğinden verebileceğin verebilirsin verilerin verini verirsen verirsin vermezsin yanıtın yanıtının yaparsın yapmadıysan yapmaman yapman yaptın yapılandır yapılandırdığın yapılandırmanı yapıştır yazabilirsin yazdığın yerleştir yetkin yetkini yineleyebilirsin yöneticinle yükleyebilirsin yüzünle çalışmalarına çalıştırdığın çalıştırmalarına çekebilirsin çevirebilirsin çevrimdışısın çevrimiçisin çıktıların öde ödememen özelleştirebilirsin şifren şifreni şirketini`.split(/\s+/);

/** A bare imperative that ends a sentence ("Tekrar dene."). A button label has no full stop. */
const IMPERATIVE = /(?<![\p{L}])(aç|al|ara|ayarla|bağla|bak|başla|başlat|bekle|belirt|bul|çalıştır|çıkar|değiştir|dene|devret|doğrula|dokun|dön|durdur|düzelt|düzenle|ekle|eşleştir|et|gir|git|gönder|güncelle|imzala|incele|indir|iste|izle|kaldır|kapat|kaydet|kopyala|kullan|kur|oku|oluştur|onayla|paylaş|reddet|sakla|seç|sil|sıfırla|sor|söyle|tanımla|tara|temizle|tıkla|tut|ver|yap|yapıştır|yapılandır|yanıtla|yaz|yenile|yönet|yükle|yükselt)(?=[.!;](\s|$))/iu;

const lower = (text: string) => text.toLocaleLowerCase("tr");

/** Possessives that only a phrase tells apart from a third person ("its"). */
const PHRASES = [
  "ajanlarının onayınızı", "program yanıtını okur", "bilgisayarını kullanmasına", "çalıştırmaların arasında",
  "yanıtına ihtiyaç", "girdine ihtiyacı", "kararına ihtiyacı", "cihazının apns", "çalıştırmalarını ve onaylarınızı",
  "anahtarlarını ve yerel", "kuruluşun imzaladı", "^telefonunda$",
];

function addressesWithSen(text: string): string | undefined {
  const words = lower(text).match(/\p{L}+/gu) ?? [];
  const word = words.find((w) => !NOT_ADDRESS.has(w) && (PRONOUNS.includes(w) || WORDS.includes(w) || ENDINGS.test(w)));
  return word ?? lower(text).match(IMPERATIVE)?.[0] ?? PHRASES.find((p) => new RegExp(p, "u").test(lower(text)));
}

const NOT_ADDRESS = new Set<string>([]);

// Said about the phone or the app ("it proves itself", "it leaves your sessions"), not to the reader.
const EXCEPT = new Set<string>([
  "Bu telefon mesajlar ve çalıştırmalar için kendini kanıtlasın",
  "Bu telefon mesajlar ve çalıştırmalar için kendini kanıtlıyor.",
  "Artık kendini kanıtlayamaz. Yeniden kullanmak için yeniden bağlayın.",
  "Özel oturumlarınızdan hemen çıkar. Yeniden kullanmak için yeniden bağlayın.",
]);

type Found = [string, string];
const isText = (n: ts.Node): n is ts.StringLiteral | ts.NoSubstitutionTemplateLiteral => ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n);

/** Every literal part of the text under a node. */
function literals(node: ts.Node, out: string[] = []): string[] {
  if (isText(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) out.push(node.text);
  ts.forEachChild(node, (child) => { literals(child, out); });
  return out;
}

/** The Turkish texts a source file holds: `tr` entries, `TR` tables, `tr ? …` branches and `n(en, tr)` pairs. */
function turkishTexts(file: string): Found[] {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const out: Found[] = [];
  const add = (node: ts.Node) => {
    const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
    for (const text of literals(node)) out.push([`${file.slice(file.indexOf("/lib/../") + 8)}:${line}`, text]);
  };
  (function visit(node: ts.Node) {
    if (ts.isPropertyAssignment(node) && node.name.getText(source) === "tr") add(node.initializer);
    else if (ts.isVariableDeclaration(node) && node.name.getText(source) === "TR" && node.initializer) add(node.initializer);
    else if (ts.isConditionalExpression(node) && /^(tr|turkish|locale === "tr"|getLocale\(\) === "tr")$/.test(node.condition.getText(source))) add(node.whenTrue);
    else if (ts.isCallExpression(node) && node.expression.getText(source) === "n" && node.arguments.length === 2) add(node.arguments[1]);
    ts.forEachChild(node, visit);
  })(source);
  return out;
}

const root = new URL("../", import.meta.url).pathname;
const sources = ["lib", "app", "components"].flatMap((dir) =>
  (readdirSync(new URL(`../${dir}/`, import.meta.url), { recursive: true }) as string[])
    .filter((name) => /\.tsx?$/.test(name) && !/\.test\./.test(name) && !name.startsWith("locales/"))
    .map((name) => `${root}lib/../${dir}/${name}`));

describe("Turkish texts say siz", () => {
  const found = (texts: Found[]) => texts.flatMap(([where, text]) => {
    const word = EXCEPT.has(text) ? undefined : addressesWithSen(text);
    return word ? [`${where}: ${word}`] : [];
  });

  it("in the app", () => {
    const texts = sources.flatMap(turkishTexts);
    expect(texts.length).toBeGreaterThan(1000);
    expect(found(texts)).toEqual([]);
  });

  it("in the system permission prompts", () => {
    const prompts = JSON.parse(readFileSync(new URL("../native-locales/tr.json", import.meta.url), "utf8"));
    expect(found(Object.entries(prompts.ios as Record<string, string>))).toEqual([]);
  });
});
