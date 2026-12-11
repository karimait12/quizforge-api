export type SupportedLanguage = 'ar' | 'fr' | 'en';

type AutomationCopy = Record<SupportedLanguage, { title: string; body: string }>;

/** All automation copy lives here. Placeholders: {count} {quizzes} {score} {days} {level} {label} {credits}. */
export const AUTOMATION_COPY: Record<string, AutomationCopy> = {
  welcome: {
    en: { title: 'Welcome to QuizForge!', body: 'Thanks for joining. Start your first quiz today.' },
    fr: { title: 'Bienvenue sur QuizForge !', body: 'Merci de nous rejoindre. Lancez votre premier quiz dès aujourd’hui.' },
    ar: { title: 'مرحباً بك في QuizForge!', body: 'شكراً لانضمامك. ابدأ أول اختبار لك اليوم.' },
  },
  daily_study_reminder: {
    en: { title: 'Time to study', body: 'A few minutes today keeps your streak alive.' },
    fr: { title: 'À vous de réviser', body: 'Quelques minutes aujourd’hui pour garder votre série.' },
    ar: { title: 'وقت المذاكرة', body: 'بضع دقائق اليوم تُبقي سلسلة تعلّمك مستمرة.' },
  },
  streak_protection: {
    en: { title: 'Protect your streak', body: 'You haven’t studied today. One quick quiz keeps your streak alive.' },
    fr: { title: 'Protégez votre série', body: 'Vous n’avez pas encore révisé aujourd’hui. Un petit quiz suffit.' },
    ar: { title: 'احمِ سلسلتك', body: 'لم تذاكر اليوم بعد. اختبار قصير واحد يُبقي سلسلتك مستمرة.' },
  },
  inactivity_3d: {
    en: { title: 'We miss you', body: 'It’s been 3 days — your next quiz is ready when you are.' },
    fr: { title: 'Vous nous manquez', body: 'Cela fait 3 jours — votre prochain quiz vous attend.' },
    ar: { title: 'اشتقنا إليك', body: 'مرت 3 أيام — اختبارك التالي جاهز عندما تكون مستعداً.' },
  },
  inactivity_7d: {
    en: { title: 'Still there?', body: 'A week has passed. Jump back in with a quick quiz.' },
    fr: { title: 'Toujours là ?', body: 'Une semaine s’est écoulée. Reprenez avec un petit quiz.' },
    ar: { title: 'ما زلت هنا؟', body: 'مرّ أسبوع. عُد باختبار سريع.' },
  },
  srs_due_cards: {
    en: { title: 'Cards due for review', body: 'You have {count} cards due. A short session keeps them fresh.' },
    fr: { title: 'Cartes à réviser', body: 'Vous avez {count} cartes à réviser. Une courte session suffit.' },
    ar: { title: 'بطاقات مستحقة للمراجعة', body: 'لديك {count} بطاقة مستحقة. جلسة قصيرة تُبقيها حاضرة.' },
  },
  weekly_summary: {
    en: { title: 'Your week in review', body: 'You took {quizzes} quizzes this week with an average score of {score}%.' },
    fr: { title: 'Votre semaine en résumé', body: 'Vous avez fait {quizzes} quiz cette semaine avec une moyenne de {score}%.' },
    ar: { title: 'ملخص أسبوعك', body: 'أنجزت {quizzes} اختباراً هذا الأسبوع بمتوسط {score}%.' },
  },
  trial_ending: {
    en: { title: 'Your trial ends soon', body: 'Your premium trial ends in {days} day(s). Upgrade anytime to keep unlimited generations.' },
    fr: { title: 'Votre essai se termine bientôt', body: 'Votre essai premium se termine dans {days} jour(s). Passez à premium à tout moment.' },
    ar: { title: 'تجربتك تنتهي قريباً', body: 'تنتهي تجربتك المميزة خلال {days} يوم. رقِّ حسابك في أي وقت للإنتاج غير المحدود.' },
  },
  credits_low: {
    en: { title: 'Credits almost out', body: 'You have {credits} generation credits left this month.' },
    fr: { title: 'Crédits presque épuisés', body: 'Il vous reste {credits} crédits de génération ce mois-ci.' },
    ar: { title: 'أوشكت رصيدك على النفاد', body: 'تبقى لك {credits} من اعتمادات التوليد هذا الشهر.' },
  },
  credits_renewed: {
    en: { title: 'Credits renewed', body: 'Your monthly generation credits are fresh again.' },
    fr: { title: 'Crédits renouvelés', body: 'Vos crédits de génération mensuels sont à nouveau disponibles.' },
    ar: { title: 'تم تجديد رصيدك', body: 'اعتمادات التوليد الشهرية جاهزة من جديد.' },
  },
  level_up: {
    en: { title: 'Level up!', body: 'You reached level {level}.' },
    fr: { title: 'Niveau supérieur !', body: 'Vous avez atteint le niveau {level}.' },
    ar: { title: 'مستوى جديد!', body: 'وصلت إلى المستوى {level}.' },
  },
  achievement_unlocked: {
    en: { title: 'Achievement unlocked!', body: '{label}' },
    fr: { title: 'Succès débloqué !', body: '{label}' },
    ar: { title: 'إنجاز جديد!', body: '{label}' },
  },
  generation_ready: {
    en: { title: 'Your study set is ready', body: 'Generation is complete — open QuizForge to explore it.' },
    fr: { title: 'Votre série est prête', body: 'La génération est terminée — ouvrez QuizForge pour la découvrir.' },
    ar: { title: 'مجموعتك جاهزة', body: 'اكتمل التوليد — افتح QuizForge لاستكشافها.' },
  },
  streak_reminder: {
    en: { title: 'Keep your streak alive!', body: 'Complete a quiz today to maintain your streak.' },
    fr: { title: 'Gardez votre série !', body: 'Terminez un quiz aujourd’hui pour garder votre série.' },
    ar: { title: 'حافِظ على سلسلتك!', body: 'أكمل اختباراً اليوم للحفاظ على سلسلتك.' },
  },
};

export function normalizeLanguage(value: unknown): SupportedLanguage {
  return value === 'ar' || value === 'fr' || value === 'en' ? value : 'en';
}

export function localizeAutomation(
  key: string,
  language: unknown,
  context: Record<string, unknown> = {},
): { title: string; body: string } | null {
  const entry = AUTOMATION_COPY[key];
  if (!entry) return null;
  const lang = normalizeLanguage(language);
  const apply = (text: string) =>
    text.replace(/\{(\w+)\}/g, (match, name: string) => {
      const value = context[name];
      return value === undefined || value === null ? match : String(value);
    });
  const copy = entry[lang] ?? entry.en;
  return { title: apply(copy.title), body: apply(copy.body) };
}
