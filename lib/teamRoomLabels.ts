import type { Locale } from "./localeRegistry";

export const roomLabels = {
  "en": {
    "title": "Team room",
    "join": "Join room",
    "leave": "Leave room",
    "claim": "Take control",
    "release": "Release control",
    "transfer": "Pass control to",
    "owner": "Controller",
    "failed": "Room changed or unavailable. Check the current state."
  },
  "tr": {
    "title": "Ekip odası",
    "join": "Odaya katıl",
    "leave": "Odadan ayrıl",
    "claim": "Kontrolü al",
    "release": "Kontrolü bırak",
    "transfer": "Kontrolü devret",
    "owner": "Kontrol eden",
    "failed": "Oda değişti veya erişilemiyor. Güncel durumu kontrol edin."
  },
  "es-419": {
    "title": "Sala del equipo",
    "join": "Entrar en la sala",
    "leave": "Salir de la sala",
    "claim": "Tomar el control",
    "release": "Soltar el control",
    "transfer": "Ceder el control a",
    "owner": "En control",
    "failed": "La sala cambió o no está disponible. Revisa el estado actual."
  },
  "fr": {
    "title": "Salle d’équipe",
    "join": "Rejoindre la salle",
    "leave": "Quitter la salle",
    "claim": "Prendre le contrôle",
    "release": "Libérer le contrôle",
    "transfer": "Passer le contrôle à",
    "owner": "Aux commandes",
    "failed": "Salle modifiée ou indisponible. Vérifiez son état."
  },
  "de": {
    "title": "Teamraum",
    "join": "Raum betreten",
    "leave": "Raum verlassen",
    "claim": "Steuerung übernehmen",
    "release": "Steuerung abgeben",
    "transfer": "Steuerung übergeben an",
    "owner": "Steuerung",
    "failed": "Raum geändert oder nicht verfügbar. Status prüfen."
  },
  "ar": {
    "title": "غرفة الفريق",
    "join": "انضم إلى الغرفة",
    "leave": "غادر الغرفة",
    "claim": "تولّ التحكم",
    "release": "اترك التحكم",
    "transfer": "سلّم التحكم إلى",
    "owner": "المتحكم",
    "failed": "تغيرت الغرفة أو تعذر الوصول إليها. تحقق من الحالة."
  },
  "pt-BR": {
    "title": "Sala da equipe",
    "join": "Entrar na sala",
    "leave": "Sair da sala",
    "claim": "Assumir controle",
    "release": "Liberar controle",
    "transfer": "Passar controle para",
    "owner": "No controle",
    "failed": "Sala alterada ou indisponível. Confira o estado atual."
  },
  "it": {
    "title": "Stanza del team",
    "join": "Entra nella stanza",
    "leave": "Esci dalla stanza",
    "claim": "Prendi il controllo",
    "release": "Lascia il controllo",
    "transfer": "Passa il controllo a",
    "owner": "Al comando",
    "failed": "Stanza modificata o non disponibile. Verifica lo stato."
  },
  "ja": {
    "title": "チームルーム",
    "join": "入室",
    "leave": "退室",
    "claim": "操作権を取得",
    "release": "操作権を放棄",
    "transfer": "操作権の譲渡先",
    "owner": "操作中",
    "failed": "ルームが変更されたか利用できません。状態を確認してください。"
  },
  "ko": {
    "title": "팀 회의실",
    "join": "입장",
    "leave": "퇴장",
    "claim": "제어권 가져오기",
    "release": "제어권 놓기",
    "transfer": "제어권 넘기기",
    "owner": "제어 중",
    "failed": "회의실이 변경되었거나 사용할 수 없습니다. 상태를 확인하세요."
  },
  "pl": {
    "title": "Pokój zespołu",
    "join": "Dołącz do pokoju",
    "leave": "Opuść pokój",
    "claim": "Przejmij kontrolę",
    "release": "Zwolnij kontrolę",
    "transfer": "Przekaż kontrolę",
    "owner": "Steruje",
    "failed": "Pokój zmieniony lub niedostępny. Sprawdź stan."
  },
  "hi": {
    "title": "टीम रूम",
    "join": "रूम में शामिल हों",
    "leave": "रूम छोड़ें",
    "claim": "नियंत्रण लें",
    "release": "नियंत्रण छोड़ें",
    "transfer": "नियंत्रण सौंपें",
    "owner": "नियंत्रक",
    "failed": "रूम बदल गया है या उपलब्ध नहीं है। स्थिति जाँचें।"
  },
  "id": {
    "title": "Ruang tim",
    "join": "Masuk ruang",
    "leave": "Keluar ruang",
    "claim": "Ambil kendali",
    "release": "Lepas kendali",
    "transfer": "Serahkan kendali ke",
    "owner": "Pengendali",
    "failed": "Ruang berubah atau tidak tersedia. Periksa status."
  },
  "zh-Hans": {
    "title": "团队房间",
    "join": "加入房间",
    "leave": "离开房间",
    "claim": "获取控制权",
    "release": "释放控制权",
    "transfer": "转交控制权给",
    "owner": "控制者",
    "failed": "房间已更改或不可用。请检查当前状态。"
  }
} satisfies Record<Locale, Record<string, string>>;
