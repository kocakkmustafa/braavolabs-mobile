import { getLocale, type Locale } from "./i18n";

// EK2-04 copy, kept apart from lib/i18n.ts (other branches change it). Every locale has every key.
export const COMMAND_KEYS = ["sshTitle", "execTitle", "runTitle", "notice", "command", "server", "container", "image"] as const;
export type CommandReviewKey = (typeof COMMAND_KEYS)[number];

const COPY: Record<Locale, Record<CommandReviewKey, string>> = {
  en: {
    sshTitle: "Your computer will run a command on a server",
    execTitle: "Your computer will run a command in a container",
    runTitle: "Your computer will start a new container with a command",
    notice: "Read the whole command first. If you approve, your computer runs exactly this, once. A command can change or delete data, and that cannot be taken back.",
    command: "Command", server: "Server", container: "Container", image: "Image",
  },
  tr: {
    sshTitle: "Bilgisayarınız bir sunucuda komut çalıştıracak",
    execTitle: "Bilgisayarınız bir konteynerde komut çalıştıracak",
    runTitle: "Bilgisayarınız bir komutla yeni bir konteyner başlatacak",
    notice: "Önce komutun tamamını okuyun. Onaylarsanız bilgisayarınız tam olarak bunu, bir kez çalıştırır. Bir komut verileri değiştirebilir ya da silebilir; bu geri alınamaz.",
    command: "Komut", server: "Sunucu", container: "Konteyner", image: "İmaj",
  },
  "es-419": {
    sshTitle: "Tu computadora ejecutará un comando en un servidor",
    execTitle: "Tu computadora ejecutará un comando en un contenedor",
    runTitle: "Tu computadora iniciará un contenedor nuevo con un comando",
    notice: "Lee primero todo el comando. Si lo apruebas, tu computadora ejecutará exactamente esto, una sola vez. Un comando puede cambiar o borrar datos, y eso no se puede deshacer.",
    command: "Comando", server: "Servidor", container: "Contenedor", image: "Imagen",
  },
  "pt-BR": {
    sshTitle: "Seu computador vai executar um comando em um servidor",
    execTitle: "Seu computador vai executar um comando em um contêiner",
    runTitle: "Seu computador vai iniciar um novo contêiner com um comando",
    notice: "Leia primeiro o comando inteiro. Se você aprovar, seu computador executará exatamente isto, uma única vez. Um comando pode alterar ou apagar dados, e isso não dá para desfazer.",
    command: "Comando", server: "Servidor", container: "Contêiner", image: "Imagem",
  },
  de: {
    sshTitle: "Dein Computer führt einen Befehl auf einem Server aus",
    execTitle: "Dein Computer führt einen Befehl in einem Container aus",
    runTitle: "Dein Computer startet einen neuen Container mit einem Befehl",
    notice: "Lies zuerst den ganzen Befehl. Wenn du genehmigst, führt dein Computer genau diesen aus, einmal. Ein Befehl kann Daten ändern oder löschen, und das lässt sich nicht zurücknehmen.",
    command: "Befehl", server: "Server", container: "Container", image: "Image",
  },
  fr: {
    sshTitle: "Votre ordinateur va exécuter une commande sur un serveur",
    execTitle: "Votre ordinateur va exécuter une commande dans un conteneur",
    runTitle: "Votre ordinateur va démarrer un nouveau conteneur avec une commande",
    notice: "Lisez d’abord toute la commande. Si vous approuvez, votre ordinateur exécutera exactement cela, une seule fois. Une commande peut modifier ou supprimer des données, et c’est irréversible.",
    command: "Commande", server: "Serveur", container: "Conteneur", image: "Image",
  },
  ja: {
    sshTitle: "コンピュータがサーバーでコマンドを実行します",
    execTitle: "コンピュータがコンテナ内でコマンドを実行します",
    runTitle: "コンピュータがコマンドを指定して新しいコンテナを起動します",
    notice: "先にコマンド全体をお読みください。承認すると、コンピュータはこのとおりのコマンドを1回だけ実行します。コマンドはデータを変更または削除することがあり、取り消しはできません。",
    command: "コマンド", server: "サーバー", container: "コンテナ", image: "イメージ",
  },
  ar: {
    sshTitle: "سيشغّل حاسوبك أمرًا على خادم",
    execTitle: "سيشغّل حاسوبك أمرًا داخل حاوية",
    runTitle: "سيبدأ حاسوبك حاوية جديدة بأمر",
    notice: "اقرأ الأمر كاملًا أولًا. إذا وافقت، فسيشغّل حاسوبك هذا الأمر تحديدًا مرة واحدة. قد يغيّر الأمر البيانات أو يحذفها، ولا يمكن التراجع عن ذلك.",
    command: "الأمر", server: "الخادم", container: "الحاوية", image: "الصورة",
  },
  it: {
    sshTitle: "Il tuo computer eseguirà un comando su un server",
    execTitle: "Il tuo computer eseguirà un comando in un container",
    runTitle: "Il tuo computer avvierà un nuovo container con un comando",
    notice: "Leggi prima tutto il comando. Se approvi, il tuo computer eseguirà esattamente questo, una sola volta. Un comando può modificare o eliminare dati e non si può annullare.",
    command: "Comando", server: "Server", container: "Container", image: "Immagine",
  },
  id: {
    sshTitle: "Komputer Anda akan menjalankan perintah di server",
    execTitle: "Komputer Anda akan menjalankan perintah di dalam kontainer",
    runTitle: "Komputer Anda akan memulai kontainer baru dengan sebuah perintah",
    notice: "Baca dulu seluruh perintahnya. Jika Anda menyetujui, komputer Anda menjalankan persis perintah ini, satu kali. Perintah dapat mengubah atau menghapus data, dan itu tidak dapat dibatalkan.",
    command: "Perintah", server: "Server", container: "Kontainer", image: "Image",
  },
  ko: {
    sshTitle: "컴퓨터가 서버에서 명령을 실행합니다",
    execTitle: "컴퓨터가 컨테이너에서 명령을 실행합니다",
    runTitle: "컴퓨터가 명령으로 새 컨테이너를 시작합니다",
    notice: "먼저 명령 전체를 읽으세요. 승인하면 컴퓨터가 정확히 이 명령을 한 번 실행합니다. 명령은 데이터를 바꾸거나 삭제할 수 있으며 되돌릴 수 없습니다.",
    command: "명령", server: "서버", container: "컨테이너", image: "이미지",
  },
  pl: {
    sshTitle: "Twój komputer uruchomi polecenie na serwerze",
    execTitle: "Twój komputer uruchomi polecenie w kontenerze",
    runTitle: "Twój komputer uruchomi nowy kontener z poleceniem",
    notice: "Najpierw przeczytaj całe polecenie. Jeśli zatwierdzisz, komputer wykona dokładnie to polecenie, jeden raz. Polecenie może zmienić lub usunąć dane i nie da się tego cofnąć.",
    command: "Polecenie", server: "Serwer", container: "Kontener", image: "Obraz",
  },
  hi: {
    sshTitle: "आपका कंप्यूटर एक सर्वर पर कमांड चलाएगा",
    execTitle: "आपका कंप्यूटर एक कंटेनर में कमांड चलाएगा",
    runTitle: "आपका कंप्यूटर एक कमांड के साथ नया कंटेनर शुरू करेगा",
    notice: "पहले पूरा कमांड पढ़ें। स्वीकृति देने पर आपका कंप्यूटर ठीक यही कमांड एक बार चलाएगा। कमांड डेटा बदल या हटा सकता है, और इसे वापस नहीं लिया जा सकता।",
    command: "कमांड", server: "सर्वर", container: "कंटेनर", image: "इमेज",
  },
  "zh-Hans": {
    sshTitle: "您的电脑将在服务器上运行命令",
    execTitle: "您的电脑将在容器中运行命令",
    runTitle: "您的电脑将用一条命令启动新容器",
    notice: "请先阅读完整命令。如果您批准，您的电脑将准确运行此命令一次。命令可能更改或删除数据，且无法撤回。",
    command: "命令", server: "服务器", container: "容器", image: "镜像",
  },
};

export const commandReviewCopy = (key: CommandReviewKey): string => (COPY[getLocale()] ?? COPY.en)[key];
