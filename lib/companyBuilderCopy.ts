import type { Locale } from "./localeRegistry";

// Feature-local strings use the app's active locale and registry.
type Labels = [start: string, prompt: string, preview: string, answer: string, next: string, confirm: string, retry: string, created: string];
export const builderCopy: Record<Locale, Labels> = {
  en: ["New workspace", "Describe the workspace and schedule (10+ characters)", "Preview", "Answer", "Next run", "Confirm and create", "Check your workspaces before requesting a new preview.", "Workspace created"],
  tr: ["Yeni çalışma alanı", "Çalışma alanını ve zamanlamayı anlatın (en az 10 karakter)", "Önizle", "Yanıtla", "Sonraki çalışma", "Onayla ve oluştur", "Yeni önizleme istemeden önce çalışma alanlarınızı kontrol edin.", "Çalışma alanı oluşturuldu"],
  "es-419": ["Nuevo espacio", "Describe el espacio y horario (mín. 10 caracteres)", "Vista previa", "Responder", "Próxima ejecución", "Confirmar y crear", "Revisa tus espacios antes de solicitar otra vista previa.", "Espacio creado"],
  "pt-BR": ["Novo espaço", "Descreva o espaço e horário (mín. 10 caracteres)", "Prévia", "Responder", "Próxima execução", "Confirmar e criar", "Confira seus espaços antes de pedir outra prévia.", "Espaço criado"],
  de: ["Neuer Arbeitsbereich", "Arbeitsbereich und Zeitplan beschreiben (mind. 10 Zeichen)", "Vorschau", "Antworten", "Nächster Lauf", "Bestätigen und erstellen", "Vor einer neuen Vorschau Arbeitsbereiche prüfen.", "Arbeitsbereich erstellt"],
  fr: ["Nouvel espace", "Décrivez l’espace et les horaires (10 caractères min.)", "Aperçu", "Répondre", "Prochaine exécution", "Confirmer et créer", "Vérifiez vos espaces avant de demander un nouvel aperçu.", "Espace créé"],
  ja: ["新規ワークスペース", "内容とスケジュールを入力（10文字以上）", "プレビュー", "回答", "次回実行", "確認して作成", "再プレビュー前にワークスペースを確認してください。", "作成しました"],
  ar: ["مساحة جديدة", "صف المساحة والجدول (10 أحرف على الأقل)", "معاينة", "إجابة", "التشغيل التالي", "تأكيد وإنشاء", "تحقق من المساحات قبل طلب معاينة جديدة.", "تم إنشاء المساحة"],
  it: ["Nuovo spazio", "Descrivi spazio e orari (min. 10 caratteri)", "Anteprima", "Rispondi", "Prossima esecuzione", "Conferma e crea", "Controlla gli spazi prima di una nuova anteprima.", "Spazio creato"],
  ko: ["새 작업 공간", "작업 공간과 일정 설명 (10자 이상)", "미리보기", "답변", "다음 실행", "확인 후 생성", "새 미리보기 전에 작업 공간을 확인하세요.", "작업 공간 생성됨"],
  id: ["Ruang kerja baru", "Jelaskan ruang dan jadwal (min. 10 karakter)", "Pratinjau", "Jawab", "Eksekusi berikutnya", "Konfirmasi dan buat", "Periksa ruang kerja sebelum meminta pratinjau baru.", "Ruang kerja dibuat"],
  pl: ["Nowy obszar", "Opisz obszar i harmonogram (min. 10 znaków)", "Podgląd", "Odpowiedz", "Następne uruchomienie", "Potwierdź i utwórz", "Sprawdź obszary przed kolejnym podglądem.", "Utworzono obszar"],
  hi: ["नया कार्यक्षेत्र", "कार्यक्षेत्र और समय बताएँ (कम से कम 10 अक्षर)", "पूर्वावलोकन", "उत्तर दें", "अगला रन", "पुष्टि करके बनाएँ", "नए पूर्वावलोकन से पहले कार्यक्षेत्र जाँचें।", "कार्यक्षेत्र बनाया गया"],
  "zh-Hans": ["新建工作区", "描述工作区和计划（至少10个字符）", "预览", "回答", "下次运行", "确认并创建", "重新预览前请检查工作区。", "工作区已创建"],
};
