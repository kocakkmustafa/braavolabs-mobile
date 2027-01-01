import { getLocale, type Locale } from "./i18n";

// MOB-12 copy, shown only with the Watch switches on. The Watch's own words are in
// native/watch-status/labels.json. Every locale has every key (tested).
export type WatchCopyKey = "sign" | "connect" | "offered" | "lost" | "notSent";
type Copy = Record<WatchCopyKey, string>;

const COPY: Record<Locale, Copy> = {
  en: {
    sign: "Let your Apple Watch decide",
    connect: "Decide on Apple Watch",
    offered: "This request is on your Apple Watch now. You can still decide here.",
    lost: "Your Apple Watch did not answer. Open Braavolabs on it and try again.",
    notSent: "Nothing was sent from your Apple Watch. The request is still open.",
  },
  tr: {
    sign: "Apple Watch’unuzun karar vermesine izin ver",
    connect: "Apple Watch’ta karar ver",
    offered: "Bu istek şu an Apple Watch’unuzda. Yine de burada karar verebilirsiniz.",
    lost: "Apple Watch’unuz yanıt vermedi. Saatte Braavolabs’ı açıp yeniden deneyin.",
    notSent: "Apple Watch’unuzdan hiçbir şey gönderilmedi. İstek hâlâ açık.",
  },
  "es-419": {
    sign: "Permitir que tu Apple Watch decida",
    connect: "Decidir en el Apple Watch",
    offered: "Esta solicitud está ahora en tu Apple Watch. También puedes decidir aquí.",
    lost: "Tu Apple Watch no respondió. Abre Braavolabs en el reloj e inténtalo de nuevo.",
    notSent: "No se envió nada desde tu Apple Watch. La solicitud sigue abierta.",
  },
  "pt-BR": {
    sign: "Permitir que seu Apple Watch decida",
    connect: "Decidir no Apple Watch",
    offered: "Esta solicitação está agora no seu Apple Watch. Você ainda pode decidir aqui.",
    lost: "Seu Apple Watch não respondeu. Abra o Braavolabs no relógio e tente de novo.",
    notSent: "Nada foi enviado do seu Apple Watch. A solicitação continua aberta.",
  },
  de: {
    sign: "Deiner Apple Watch Entscheidungen erlauben",
    connect: "Auf der Apple Watch entscheiden",
    offered: "Diese Anfrage ist jetzt auf deiner Apple Watch. Du kannst weiterhin hier entscheiden.",
    lost: "Deine Apple Watch hat nicht geantwortet. Öffne dort Braavolabs und versuche es erneut.",
    notSent: "Von deiner Apple Watch wurde nichts gesendet. Die Anfrage ist noch offen.",
  },
  fr: {
    sign: "Autoriser votre Apple Watch à décider",
    connect: "Décider sur l’Apple Watch",
    offered: "Cette demande est maintenant sur votre Apple Watch. Vous pouvez toujours décider ici.",
    lost: "Votre Apple Watch n’a pas répondu. Ouvrez-y Braavolabs et réessayez.",
    notSent: "Rien n’a été envoyé depuis votre Apple Watch. La demande est toujours ouverte.",
  },
  ja: {
    sign: "Apple Watchでの回答を許可",
    connect: "Apple Watchで回答",
    offered: "このリクエストは今Apple Watchに表示されています。ここでも回答できます。",
    lost: "Apple Watchから応答がありません。Apple WatchでBraavolabsを開いて、もう一度お試しください。",
    notSent: "Apple Watchからは何も送信されていません。リクエストは開いたままです。",
  },
  ar: {
    sign: "السماح لساعة Apple Watch باتخاذ القرار",
    connect: "اتخاذ القرار على Apple Watch",
    offered: "هذا الطلب معروض الآن على Apple Watch. لا يزال بإمكانك اتخاذ القرار هنا.",
    lost: "لم تستجب Apple Watch. افتح Braavolabs عليها وحاول مرة أخرى.",
    notSent: "لم يُرسل أي شيء من Apple Watch. لا يزال الطلب مفتوحًا.",
  },
  it: {
    sign: "Consenti al tuo Apple Watch di decidere",
    connect: "Decidi su Apple Watch",
    offered: "Questa richiesta è ora sul tuo Apple Watch. Puoi comunque decidere qui.",
    lost: "Il tuo Apple Watch non ha risposto. Apri Braavolabs sull’orologio e riprova.",
    notSent: "Non è stato inviato nulla dal tuo Apple Watch. La richiesta è ancora aperta.",
  },
  ko: {
    sign: "Apple Watch에서 결정하도록 허용",
    connect: "Apple Watch에서 결정",
    offered: "이 요청이 지금 Apple Watch에 표시됩니다. 여기에서도 결정할 수 있습니다.",
    lost: "Apple Watch가 응답하지 않았습니다. 시계에서 Braavolabs를 열고 다시 시도하세요.",
    notSent: "Apple Watch에서 전송된 것이 없습니다. 요청은 아직 열려 있습니다.",
  },
  id: {
    sign: "Izinkan Apple Watch Anda memutuskan",
    connect: "Putuskan di Apple Watch",
    offered: "Permintaan ini sekarang ada di Apple Watch Anda. Anda tetap dapat memutuskan di sini.",
    lost: "Apple Watch Anda tidak merespons. Buka Braavolabs di jam dan coba lagi.",
    notSent: "Tidak ada yang dikirim dari Apple Watch Anda. Permintaan masih terbuka.",
  },
  pl: {
    sign: "Zezwól Apple Watch na podjęcie decyzji",
    connect: "Zdecyduj na Apple Watch",
    offered: "Ta prośba jest teraz na Twoim Apple Watch. Nadal możesz zdecydować tutaj.",
    lost: "Apple Watch nie odpowiedział. Otwórz na nim Braavolabs i spróbuj ponownie.",
    notSent: "Z Apple Watch nic nie wysłano. Prośba jest nadal otwarta.",
  },
  hi: {
    sign: "अपनी Apple Watch को निर्णय लेने दें",
    connect: "Apple Watch पर निर्णय लें",
    offered: "यह अनुरोध अब आपकी Apple Watch पर है। आप यहाँ भी निर्णय ले सकते हैं।",
    lost: "आपकी Apple Watch ने जवाब नहीं दिया। उस पर Braavolabs खोलें और फिर कोशिश करें।",
    notSent: "आपकी Apple Watch से कुछ नहीं भेजा गया। अनुरोध अब भी खुला है।",
  },
  "zh-Hans": {
    sign: "允许你的 Apple Watch 做决定",
    connect: "在 Apple Watch 上决定",
    offered: "该请求现在显示在你的 Apple Watch 上。你仍可在此处决定。",
    lost: "你的 Apple Watch 没有响应。请在手表上打开 Braavolabs 后重试。",
    notSent: "未从你的 Apple Watch 发送任何内容。该请求仍处于打开状态。",
  },
};

export function watchCopy(key: WatchCopyKey, locale: Locale = getLocale()): string {
  return (COPY[locale] ?? COPY.en)[key];
}

export const WATCH_COPY_FOR_TESTS = COPY;
