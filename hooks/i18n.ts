// Sattva mod's words for people, one row per string: English is required, any other language falls back to it.
// Text for the agent (handoffPrompt, the marker) stays English and is not here. de/fr/es are machine translations.

export const LANGS = ['en', 'ru', 'de', 'fr', 'es'] as const
export type Lang = (typeof LANGS)[number]
export type Row<V> = { en: V } & Partial<Record<Exclude<Lang, 'en'>, V>>

export const pick = <V>(row: Row<V>, lang: Lang): V => row[lang] ?? row.en

const rows = <T extends Record<string, Row<unknown>>>(t: T) => t

const T = rows({
  status: { en: 'status', ru: 'статус', de: 'Status', fr: 'statut', es: 'estado' },
  plan: { en: 'Plan', ru: 'План', de: 'Plan', fr: 'Plan', es: 'Plan' },
  context: { en: 'Context', ru: 'Контекст', de: 'Kontext', fr: 'Contexte', es: 'Contexto' },
  handoff: { en: 'Hand off', ru: 'Передать', de: 'Übergeben', fr: 'Transmettre', es: 'Traspasar' },
  later: { en: 'Later', ru: 'Позже', de: 'Später', fr: 'Plus tard', es: 'Más tarde' },
  clean: { en: 'Start clean', ru: 'Начать чисто', de: 'Sauber starten', fr: 'Repartir à neuf', es: 'Empezar limpio' },
  save: { en: 'Save and start', ru: 'Записать и начать', de: 'Speichern und starten', fr: 'Enregistrer et repartir', es: 'Guardar y empezar' },
  cleanNote: {
    en: 'Start clean — no re-reading; anything not saved in the plan is lost',
    ru: 'Начать чисто — без перечитывания, незаписанное в план пропадёт',
    de: 'Sauber starten — ohne erneutes Lesen; was nicht im Plan steht, geht verloren',
    fr: 'Repartir à neuf — sans relecture ; ce qui n’est pas dans le plan est perdu',
    es: 'Empezar limpio: sin releer; lo que no esté en el plan se pierde',
  },
  unbound: {
    en: (name: string) => `Sattva: plan ${name} is not this session's yet`,
    ru: (name: string) => `Sattva: план ${name} ещё не привязан к этой сессии`,
    de: (name: string) => `Sattva: Plan ${name} gehört noch nicht zu dieser Sitzung`,
    fr: (name: string) => `Sattva : le plan ${name} n’est pas encore lié à cette session`,
    es: (name: string) => `Sattva: el plan ${name} aún no está vinculado a esta sesión`,
  },
  h: { en: 'h', ru: 'ч' },
  min: { en: 'min', ru: 'мин' },
  cold: {
    en: (ago: string, k: string) => `Cache went cold (${ago} ago): the next answer re-reads ${k} from scratch`,
    ru: (ago: string, k: string) => `Кэш остыл (${ago} назад): следующий ответ перечитает ${k} заново`,
    de: (ago: string, k: string) => `Cache abgekühlt (vor ${ago}): die nächste Antwort liest ${k} neu`,
    fr: (ago: string, k: string) => `Cache refroidi (il y a ${ago}) : la prochaine réponse relira ${k} en entier`,
    es: (ago: string, k: string) => `Caché enfriada (hace ${ago}): la siguiente respuesta releerá ${k} desde cero`,
  },
  noPlan: {
    en: 'No active Sattva plan — nothing to hand off.',
    ru: 'Нет активного плана Sattva — передавать нечего.',
    de: 'Kein aktiver Sattva-Plan — nichts zu übergeben.',
    fr: 'Aucun plan Sattva actif — rien à transmettre.',
    es: 'No hay un plan activo de Sattva: nada que traspasar.',
  },
  waitAgents: {
    en: 'Sattva: wait for the subagents to finish, then hand off.',
    ru: 'Sattva: дождитесь субагентов, потом передавайте задачу.',
    de: 'Sattva: Warte, bis die Subagenten fertig sind, dann übergeben.',
    fr: 'Sattva : attendez la fin des sous-agents, puis transmettez.',
    es: 'Sattva: espera a que terminen los subagentes y luego traspasa.',
  },
  handoffStarted: {
    en: 'Sattva: the agent updates the plan, then the session clears and the next command lands in the prompt box.',
    ru: 'Sattva: агент обновит план, затем сессия очистится и следующая команда встанет в поле ввода.',
    de: 'Sattva: Der Agent aktualisiert den Plan, dann wird die Sitzung geleert und der nächste Befehl steht im Eingabefeld.',
    fr: 'Sattva : l’agent met le plan à jour, puis la session est vidée et la commande suivante arrive dans la zone de saisie.',
    es: 'Sattva: el agente actualiza el plan, luego la sesión se vacía y el siguiente comando aparece en el cuadro de entrada.',
  },
  noNext: {
    en: 'Sattva: the plan has no next command — nothing to start.',
    ru: 'Sattva: у плана нет следующей команды — начинать нечего.',
    de: 'Sattva: Der Plan hat keinen nächsten Befehl — nichts zu starten.',
    fr: 'Sattva : le plan n’a pas de commande suivante — rien à lancer.',
    es: 'Sattva: el plan no tiene siguiente comando: nada que iniciar.',
  },
  clearFailed: {
    en: (cmd: string) => `Sattva: could not clear the session — run /clear and paste ${cmd}`,
    ru: (cmd: string) => `Sattva: не удалось очистить сессию — выполните /clear и вставьте ${cmd}`,
    de: (cmd: string) => `Sattva: Sitzung konnte nicht geleert werden — führe /clear aus und füge ${cmd} ein`,
    fr: (cmd: string) => `Sattva : impossible de vider la session — lancez /clear et collez ${cmd}`,
    es: (cmd: string) => `Sattva: no se pudo vaciar la sesión; ejecuta /clear y pega ${cmd}`,
  },
  handoffNotDone: {
    en: 'Sattva: handoff not finished — the plan was not updated, the context stays',
    ru: 'Sattva: передача не завершена — план не обновлён, контекст остался',
    de: 'Sattva: Übergabe nicht abgeschlossen — Plan nicht aktualisiert, Kontext bleibt',
    fr: 'Sattva : transmission inachevée — plan non mis à jour, le contexte reste',
    es: 'Sattva: traspaso sin terminar: el plan no se actualizó, el contexto se mantiene',
  },
  // the side panel; r_<code> is why a session waits (codes: skills/sessions/scripts/triage.mjs)
  waitYou: { en: 'Waiting for you', ru: 'Ждут вас', de: 'Warten auf dich', fr: 'En attente de vous', es: 'Te esperan' },
  // the title with the count of the orchestrator view: N rows of the owner's actions, K of them not recognised (below, no command, outside N)
  waitYouN: { en: (n: string) => `Waiting for you · ${n}`, ru: (n: string) => `Ждут вас · ${n}`, de: (n: string) => `Warten auf dich · ${n}`, fr: (n: string) => `En attente de vous · ${n}`, es: (n: string) => `Te esperan · ${n}` },
  waitYouNK: { en: (n: string, k: string) => `Waiting for you · ${n} (+${k} not recognised)`, ru: (n: string, k: string) => `Ждут вас · ${n} (+${k} не распознано)`, de: (n: string, k: string) => `Warten auf dich · ${n} (+${k} nicht erkannt)`, fr: (n: string, k: string) => `En attente de vous · ${n} (+${k} non reconnu)`, es: (n: string, k: string) => `Te esperan · ${n} (+${k} no reconocido)` },
  verifyAccepted: { en: 'accepted by the owner', ru: 'принято владельцем', de: 'vom Eigentümer angenommen', fr: 'accepté par le propriétaire', es: 'aceptado por el propietario' },
  nobody: { en: 'nobody is waiting', ru: 'никто не ждёт', de: 'niemand wartet', fr: 'personne n’attend', es: 'nadie espera' },
  checkedOf: { en: (n: string, m: string) => `checked ${n} of ${m}`, ru: (n: string, m: string) => `проверено ${n} из ${m}`, de: (n: string, m: string) => `${n} von ${m} geprüft`, fr: (n: string, m: string) => `${n} sur ${m} vérifiées`, es: (n: string, m: string) => `${n} de ${m} revisadas` },
  chatsLine: { en: (n: string, k: string) => `${n} more chats without a task${k !== '0' ? `, task unknown for ${k}` : ''}`, ru: (n: string, k: string) => `ещё чатов без задачи: ${n}${k !== '0' ? `, задача неизвестна у ${k}` : ''}`, de: (n: string, k: string) => `${n} weitere Chats ohne Aufgabe${k !== '0' ? `, Aufgabe unbekannt bei ${k}` : ''}`, fr: (n: string, k: string) => `${n} autres discussions sans tâche${k !== '0' ? `, tâche inconnue pour ${k}` : ''}`, es: (n: string, k: string) => `${n} chats más sin tarea${k !== '0' ? `, tarea desconocida en ${k}` : ''}` },
  counting: { en: (n: string) => `counting, ${n} left to read`, ru: (n: string) => `считаю, осталось прочитать ${n}`, de: (n: string) => `zähle, noch ${n} zu lesen`, fr: (n: string) => `calcul en cours, ${n} à lire`, es: (n: string) => `contando, faltan ${n} por leer` },
  sessions: { en: 'Child sessions', ru: 'Субсессии', de: 'Untersitzungen', fr: 'Sous-sessions', es: 'Subsesiones' },
  noSessions: { en: 'no child sessions', ru: 'субсессий нет', de: 'keine Untersitzungen', fr: 'aucune sous-session', es: 'no hay subsesiones' },
  noData: { en: 'no data on child sessions', ru: 'нет данных о субсессиях', de: 'keine Daten zu Untersitzungen', fr: 'aucune donnée sur les sous-sessions', es: 'sin datos de las subsesiones' },
  noOwnPlan: { en: 'no plan', ru: 'плана нет', de: 'kein Plan', fr: 'aucun plan', es: 'sin plan' },
  checks: { en: 'Checks', ru: 'Проверки', de: 'Prüfungen', fr: 'Vérifications', es: 'Comprobaciones' },
  spend: { en: 'Cost', ru: 'Расход', de: 'Kosten', fr: 'Coût', es: 'Coste' },
  thisSession: { en: 'this session', ru: 'эта сессия', de: 'diese Sitzung', fr: 'cette session', es: 'esta sesión' },
  notRun: { en: 'not run', ru: 'не запускалась', de: 'nicht gelaufen', fr: 'non lancée', es: 'no ejecutada' },
  more: { en: (n: string) => `${n} more`, ru: (n: string) => `ещё ${n}`, de: (n: string) => `${n} weitere`, fr: (n: string) => `encore ${n}`, es: (n: string) => `${n} más` },
  staleAt: { en: (time: string) => `stale · data from ${time}`, ru: (time: string) => `устарело · данные от ${time}`, de: (time: string) => `veraltet · Daten von ${time}`, fr: (time: string) => `périmé · données de ${time}`, es: (time: string) => `desactualizado · datos de las ${time}` },
  // the task map
  mapShort: { en: 'Task map', ru: 'Карта задач', de: 'Aufgabenkarte', fr: 'Carte des tâches', es: 'Mapa de tareas' },
  mapTitle: { en: 'Task map · whole project', ru: 'Карта задач · весь проект', de: 'Aufgabenkarte · ganzes Projekt', fr: 'Carte des tâches · tout le projet', es: 'Mapa de tareas · todo el proyecto' },
  scopeTasks: { en: 'tasks of this session', ru: 'задачи этой сессии', de: 'Aufgaben dieser Sitzung', fr: 'tâches de cette session', es: 'tareas de esta sesión' },
  mapDone: { en: (n: string) => `done: ${n}`, ru: (n: string) => `готово: ${n}`, de: (n: string) => `fertig: ${n}`, fr: (n: string) => `terminées : ${n}`, es: (n: string) => `listas: ${n}` },
  mapAhead: { en: 'ahead', ru: 'впереди', de: 'voraus', fr: 'à venir', es: 'por delante' },
  mapWhy: { en: 'Why', ru: 'Зачем', de: 'Wozu', fr: 'Pourquoi', es: 'Para qué' },
  mapNow: { en: 'Now', ru: 'Сейчас', de: 'Jetzt', fr: 'Maintenant', es: 'Ahora' },
  mapPartial: { en: 'map is incomplete, still reading', ru: 'карта неполная, читаю дальше', de: 'Karte unvollständig, lese weiter', fr: 'carte incomplète, lecture en cours', es: 'mapa incompleto, sigo leyendo' },
  stWorking: { en: 'working', ru: 'работает', de: 'arbeitet', fr: 'travaille', es: 'trabajando' },
  stWaiting: { en: 'waits', ru: 'ждёт', de: 'wartet', fr: 'attend', es: 'espera' },
  stIdle: { en: 'idle', ru: 'не работает', de: 'ruht', fr: 'au repos', es: 'inactiva' },
  stUnknown: { en: 'unknown', ru: 'неизвестно', de: 'unbekannt', fr: 'inconnu', es: 'desconocido' },
  stReady: { en: 'done', ru: 'готово', de: 'fertig', fr: 'terminée', es: 'terminada' },
  // the overall progress and the stages of a task
  total: { en: (d: string, m: string) => `Done ${d} of ${m}`, ru: (d: string, m: string) => `Готово ${d} из ${m}`, de: (d: string, m: string) => `${d} von ${m} fertig`, fr: (d: string, m: string) => `Terminé : ${d} sur ${m}`, es: (d: string, m: string) => `Listo: ${d} de ${m}` },
  nDone: { en: (n: string) => `done ${n}`, ru: (n: string) => `готово ${n}`, de: (n: string) => `fertig ${n}`, fr: (n: string) => `terminé ${n}`, es: (n: string) => `listo ${n}` },
  nDoing: { en: (n: string) => `in progress ${n}`, ru: (n: string) => `в работе ${n}`, de: (n: string) => `in Arbeit ${n}`, fr: (n: string) => `en cours ${n}`, es: (n: string) => `en curso ${n}` },
  nWaits: { en: (n: string) => `waiting for you ${n}`, ru: (n: string) => `ждёт вас ${n}`, de: (n: string) => `wartet auf dich ${n}`, fr: (n: string) => `vous attend ${n}`, es: (n: string) => `te espera ${n}` },
  nRest: { en: (n: string) => `idle or unknown ${n}`, ru: (n: string) => `стоит или неизвестно ${n}`, de: (n: string) => `ruht oder unbekannt ${n}`, fr: (n: string) => `à l’arrêt ou inconnu ${n}`, es: (n: string) => `parado o desconocido ${n}` },
  roadmapBar: { en: (d: string, m: string) => `Roadmap: done ${d} of ${m}`, ru: (d: string, m: string) => `Дорожная карта: готово ${d} из ${m}`, de: (d: string, m: string) => `Roadmap: ${d} von ${m} fertig`, fr: (d: string, m: string) => `Feuille de route : ${d} sur ${m}`, es: (d: string, m: string) => `Hoja de ruta: ${d} de ${m}` },
  // short words: five of them stand side by side under the trail's circles
  sIntent: { en: 'intent', ru: 'intent', de: 'Intent', fr: 'intent', es: 'intent' },
  sPlan: { en: 'plan', ru: 'план', de: 'Plan', fr: 'plan', es: 'plan' },
  sCode: { en: 'code', ru: 'код', de: 'Code', fr: 'code', es: 'código' },
  sCheck: { en: 'check', ru: 'проверка', de: 'Prüfung', fr: 'contrôle', es: 'control' },
  sRelease: { en: 'release', ru: 'выпуск', de: 'Release', fr: 'sortie', es: 'entrega' },
  checkFailed: { en: 'check failed', ru: 'проверка не пройдена', de: 'Prüfung nicht bestanden', fr: 'contrôle échoué', es: 'control no superado' },
  // p = the picker's model, given only when the step runs on another one
  economyNow: {
    en: (m: string, p = '') => (p ? `economy · ${m} — step; picker ${p}` : `economy · ${m}`),
    ru: (m: string, p = '') => (p ? `экономия · ${m} — шаг; пикер ${p}` : `экономия · ${m}`),
    de: (m: string, p = '') => (p ? `Sparmodus · ${m}; Picker ${p}` : `Sparmodus · ${m}`),
    fr: (m: string, p = '') => (p ? `économie · ${m} ; sélecteur ${p}` : `économie · ${m}`),
    es: (m: string, p = '') => (p ? `economía · ${m}; selector ${p}` : `economía · ${m}`),
  },
  economyFail: {
    en: (why: string) => `economy: no model switch (${why})`,
    ru: (why: string) => `экономия: модель не подменена (${why})`,
    de: (why: string) => `Sparmodus: Modell nicht gewechselt (${why})`,
    fr: (why: string) => `économie : modèle inchangé (${why})`,
    es: (why: string) => `economía: modelo sin cambiar (${why})`,
  },
  panelChip: { en: 'panel', ru: 'панель', de: 'Panel', fr: 'panneau', es: 'panel' },
  panelOpened: { en: 'Sattva panel opened.', ru: 'Панель Sattva открыта.', de: 'Sattva-Panel geöffnet.', fr: 'Panneau Sattva ouvert.', es: 'Panel de Sattva abierto.' },
  panelWaits: { en: (reason: string) => `Sattva panel is not drawn yet: ${reason}`, ru: (reason: string) => `Панель Sattva пока не видна: ${reason}`, de: (reason: string) => `Sattva-Panel noch nicht sichtbar: ${reason}`, fr: (reason: string) => `Panneau Sattva pas encore affiché : ${reason}`, es: (reason: string) => `El panel de Sattva aún no se ve: ${reason}` },
  // the orchestrator view of the side panel
  // the one line a folded block stands behind: its name and a number, a sum or a status
  foldLine: { en: (name: string, n: string) => `${name}: ${n}`, ru: (name: string, n: string) => `${name}: ${n}`, de: (name: string, n: string) => `${name}: ${n}`, fr: (name: string, n: string) => `${name} : ${n}`, es: (name: string, n: string) => `${name}: ${n}` },
  working: { en: 'Working', ru: 'Работают', de: 'Arbeiten', fr: 'Au travail', es: 'Trabajando' },
  tests: { en: 'Tests', ru: 'Тесты', de: 'Tests', fr: 'Tests', es: 'Pruebas' },
  testRun: { en: (n: string, time: string) => `▶ ${n} · running ${time}`, ru: (n: string, time: string) => `▶ ${n} · идёт ${time}`, de: (n: string, time: string) => `▶ ${n} · läuft ${time}`, fr: (n: string, time: string) => `▶ ${n} · en cours ${time}`, es: (n: string, time: string) => `▶ ${n} · corre ${time}` },
  testWaits: { en: (n: string, time: string) => `⏳ ${n} · queued ${time}`, ru: (n: string, time: string) => `⏳ ${n} · в очереди ${time}`, de: (n: string, time: string) => `⏳ ${n} · wartet ${time}`, fr: (n: string, time: string) => `⏳ ${n} · en attente ${time}`, es: (n: string, time: string) => `⏳ ${n} · en cola ${time}` },
  otherSession: { en: 'another session', ru: 'другая сессия', de: 'andere Sitzung', fr: 'autre session', es: 'otra sesión' },
  mergeReady: { en: 'Ready to merge', ru: 'Готово к вливанию', de: 'Bereit zum Mergen', fr: 'Prêt à fusionner', es: 'Listo para fusionar' },
  mergeAsk: { en: 'ask to merge', ru: 'попросить влить', de: 'Merge anfragen', fr: 'demander la fusion', es: 'pedir la fusión' },
  mergeText: { en: (branch: string, base: string, title: string) => `Merge the branch ${branch} (session «${title}») into the local ${base}: the plan is checked.`, ru: (branch: string, base: string, title: string) => `Влей ветку ${branch} (сессия «${title}») в локальный ${base}: план проверен.`, de: (branch: string, base: string, title: string) => `Merge den Branch ${branch} (Sitzung «${title}») in das lokale ${base}: Der Plan ist geprüft.`, fr: (branch: string, base: string, title: string) => `Fusionne la branche ${branch} (session « ${title} ») dans le ${base} local : le plan est vérifié.`, es: (branch: string, base: string, title: string) => `Fusiona la rama ${branch} (sesión «${title}») en el ${base} local: el plan está verificado.` },
  early: { en: 'Too early', ru: 'Пока рано', de: 'Noch zu früh', fr: 'Trop tôt', es: 'Aún es pronto' },
  queue: { en: 'Queue', ru: 'Очередь', de: 'Warteschlange', fr: 'File d’attente', es: 'Cola' },
  queueReady: { en: 'ready to start', ru: 'готова к запуску', de: 'startbereit', fr: 'prête à lancer', es: 'lista para iniciar' },
  queueNoCrit: { en: 'no criterion', ru: 'без критерия', de: 'ohne Kriterium', fr: 'sans critère', es: 'sin criterio' },
  queueWho: {
    en: (w: string) => ({ session: 'session', orchestrator: 'orchestrator', owner: 'owner' })[w] ?? '—',
    ru: (w: string) => ({ session: 'сессия', orchestrator: 'оркестратор', owner: 'владелец' })[w] ?? '—',
    de: (w: string) => ({ session: 'Sitzung', orchestrator: 'Orchestrator', owner: 'Inhaber' })[w] ?? '—',
    fr: (w: string) => ({ session: 'session', orchestrator: 'orchestrateur', owner: 'propriétaire' })[w] ?? '—',
    es: (w: string) => ({ session: 'sesión', orchestrator: 'orquestador', owner: 'propietario' })[w] ?? '—',
  },
  queueDone: { en: (n: string) => `closed (7 days): ${n}`, ru: (n: string) => `закрыто (7 дней): ${n}`, de: (n: string) => `geschlossen (7 Tage): ${n}`, fr: (n: string) => `clos (7 jours) : ${n}`, es: (n: string) => `cerrado (7 días): ${n}` },
  r_queue_held: { en: (a: string) => `did not start: ${a}`, ru: (a: string) => `не запустилась: ${a}`, de: (a: string) => `nicht gestartet: ${a}`, fr: (a: string) => `non lancée : ${a}`, es: (a: string) => `no se inició: ${a}` },
  r_queue_stopped: { en: (a: string) => `stopped: ${a}`, ru: (a: string) => `остановлена: ${a}`, de: (a: string) => `gestoppt: ${a}`, fr: (a: string) => `arrêtée : ${a}`, es: (a: string) => `detenida: ${a}` },
  idleCount: { en: (n: string) => `Idle: ${n}`, ru: (n: string) => `Стоят: ${n}`, de: (n: string) => `Ruhen: ${n}`, fr: (n: string) => `À l’arrêt : ${n}`, es: (n: string) => `Paradas: ${n}` },
  archiveCount: { en: (n: string) => `Archive: ${n}`, ru: (n: string) => `Архив: ${n}`, de: (n: string) => `Archiv: ${n}`, fr: (n: string) => `Archives : ${n}`, es: (n: string) => `Archivo: ${n}` },
  archiveNoTask: { en: 'no task', ru: 'без задачи', de: 'ohne Aufgabe', fr: 'sans tâche', es: 'sin tarea' },
  archiveUnknown: { en: 'task unknown', ru: 'задача неизвестна', de: 'Aufgabe unbekannt', fr: 'tâche inconnue', es: 'tarea desconocida' },
  startedBy: { en: (title: string) => `started by: ${title}`, ru: (title: string) => `запустила: ${title}`, de: (title: string) => `gestartet von: ${title}`, fr: (title: string) => `lancée par : ${title}`, es: (title: string) => `iniciada por: ${title}` },
  ownTitle: { en: 'This session', ru: 'Эта сессия', de: 'Diese Sitzung', fr: 'Cette session', es: 'Esta sesión' },
  copied: { en: 'command copied', ru: 'команда скопирована', de: 'Befehl kopiert', fr: 'commande copiée', es: 'comando copiado' },
  notOpened: { en: 'the session did not open', ru: 'сессия не открылась', de: 'die Sitzung hat sich nicht geöffnet', fr: 'la session ne s’est pas ouverte', es: 'la sesión no se abrió' },
  openUnknown: { en: 'cannot tell whether the session opened', ru: 'не знаю, открылась ли сессия', de: 'unklar, ob die Sitzung geöffnet wurde', fr: 'impossible de dire si la session s’est ouverte', es: 'no sé si la sesión se abrió' },
  notCopied: { en: 'the command was not copied', ru: 'команда не скопировалась', de: 'der Befehl wurde nicht kopiert', fr: 'la commande n’a pas été copiée', es: 'el comando no se copió' },
  minutes: { en: (n: string) => `${n} min`, ru: (n: string) => `${n} мин`, de: (n: string) => `${n} Min.`, fr: (n: string) => `${n} min`, es: (n: string) => `${n} min` },
  hours: { en: (n: string) => `${n} h`, ru: (n: string) => `${n} ч`, de: (n: string) => `${n} Std.`, fr: (n: string) => `${n} h`, es: (n: string) => `${n} h` },
  days: { en: (n: string) => `${n} d`, ru: (n: string) => `${n} дн`, de: (n: string) => `${n} Tg.`, fr: (n: string) => `${n} j`, es: (n: string) => `${n} d` },
  familyCost: { en: (usd: string) => `whole family $${usd}`, ru: (usd: string) => `вся семья $${usd}`, de: (usd: string) => `ganze Familie $${usd}`, fr: (usd: string) => `toute la famille $${usd}`, es: (usd: string) => `toda la familia $${usd}` },
  costUnknown: { en: (n: string) => `unknown for ${n}`, ru: (n: string) => `неизвестно у ${n}`, de: (n: string) => `unbekannt bei ${n}`, fr: (n: string) => `inconnu pour ${n}`, es: (n: string) => `desconocido en ${n}` },
  apiPrices: { en: 'at API prices, not a bill', ru: 'по ценам API, это не счёт', de: 'zu API-Preisen, keine Rechnung', fr: 'aux prix de l’API, pas une facture', es: 'a precios de la API, no es una factura' },
  mapLine: { en: (done: string, open: string, ahead: string) => `done ${done} · started ${open} · ahead ${ahead}`, ru: (done: string, open: string, ahead: string) => `готово ${done} · начато ${open} · впереди ${ahead}`, de: (done: string, open: string, ahead: string) => `fertig ${done} · begonnen ${open} · voraus ${ahead}`, fr: (done: string, open: string, ahead: string) => `terminées ${done} · commencées ${open} · à venir ${ahead}`, es: (done: string, open: string, ahead: string) => `listas ${done} · empezadas ${open} · por delante ${ahead}` },
  r_human: { en: (a: string) => `only you can run this command: ${a.match(/^\/sattva:([\w-]+)/)?.[1] ?? a}`, ru: (a: string) => `эту команду запускаете вы: ${a.match(/^\/sattva:([\w-]+)/)?.[1] ?? a}`, de: (a: string) => `diesen Befehl startest du: ${a.match(/^\/sattva:([\w-]+)/)?.[1] ?? a}`, fr: (a: string) => `vous seul lancez cette commande : ${a.match(/^\/sattva:([\w-]+)/)?.[1] ?? a}`, es: (a: string) => `este comando lo lanzas tú: ${a.match(/^\/sattva:([\w-]+)/)?.[1] ?? a}` },
  r_answer: { en: 'waits for your answer', ru: 'ждёт вашего ответа', de: 'wartet auf deine Antwort', fr: 'attend votre réponse', es: 'espera tu respuesta' },
  r_failed: { en: 'the turn failed or was stopped', ru: 'ход упал или остановлен', de: 'Zug fehlgeschlagen oder gestoppt', fr: 'tour échoué ou arrêté', es: 'el turno falló o se detuvo' },
  r_accept: { en: 'unproven checks: accept', ru: 'не доказано: нужен accept', de: 'unbewiesen: accept nötig', fr: 'non prouvé : accept requis', es: 'sin probar: hace falta accept' },
  r_blocked: { en: (a: string) => `BLOCKED: ${a}`, ru: (a: string) => `BLOCKED: ${a}`, de: (a: string) => `BLOCKED: ${a}`, fr: (a: string) => `BLOCKED: ${a}`, es: (a: string) => `BLOCKED: ${a}` },
  r_approve: { en: 'the plan waits for Approve', ru: 'план ждёт Approve', de: 'Plan wartet auf Approve', fr: 'le plan attend Approve', es: 'el plan espera Approve' },
  r_release: { en: (a: string) => `release steps: ${a}`, ru: (a: string) => `шаги релиза: ${a}`, de: (a: string) => `Release-Schritte: ${a}`, fr: (a: string) => `étapes de release : ${a}`, es: (a: string) => `pasos de release: ${a}` },
  r_intent: { en: 'an intent without a plan', ru: 'intent без плана', de: 'Intent ohne Plan', fr: 'intent sans plan', es: 'intent sin plan' },
  r_dirty: { en: (a: string) => `uncommitted files: ${a}`, ru: (a: string) => `незакоммиченные файлы: ${a}`, de: (a: string) => `nicht committete Dateien: ${a}`, fr: (a: string) => `fichiers non commités : ${a}`, es: (a: string) => `archivos sin commit: ${a}` },
  r_ignored: { en: (a: string) => `ignored files go with the worktree: ${a}`, ru: (a: string) => `игнорируемые файлы удалятся с worktree: ${a}`, de: (a: string) => `ignorierte Dateien verschwinden mit dem Worktree: ${a}`, fr: (a: string) => `fichiers ignorés perdus avec le worktree : ${a}`, es: (a: string) => `archivos ignorados se pierden con el worktree: ${a}` },
  r_merge: { en: (a: string) => `merge ${a}`, ru: (a: string) => `влить ${a}`, de: (a: string) => `mergen: ${a}`, fr: (a: string) => `fusionner ${a}`, es: (a: string) => `fusionar ${a}` },
  r_unrecognised: { en: (a: string) => `not recognised: ${a}`, ru: (a: string) => `не распознано: ${a}`, de: (a: string) => `nicht erkannt: ${a}`, fr: (a: string) => `non reconnu : ${a}`, es: (a: string) => `no reconocido: ${a}` },
  r_stuck: { en: (a: string) => `no progress after ${a}`, ru: (a: string) => `не продвинулась после ${a}`, de: (a: string) => `kein Fortschritt nach ${a}`, fr: (a: string) => `pas de progrès après ${a}`, es: (a: string) => `sin avance tras ${a}` },
  r_path: { en: 'the plan path failed the check', ru: 'путь плана не прошёл проверку', de: 'Planpfad nicht zulässig', fr: 'chemin du plan refusé', es: 'ruta del plan no válida' },
  r_owner: { en: (a: string) => `the plan is held by ${a}`, ru: (a: string) => `план ведёт ${a}`, de: (a: string) => `Plan wird geführt von ${a}`, fr: (a: string) => `plan tenu par ${a}`, es: (a: string) => `el plan lo lleva ${a}` },
  r_unknown: { en: 'state unknown', ru: 'состояние неизвестно', de: 'Zustand unbekannt', fr: 'état inconnu', es: 'estado desconocido' },
  r_state: { en: 'state not recognised', ru: 'состояние не распознано', de: 'Zustand nicht erkannt', fr: 'état non reconnu', es: 'estado no reconocido' },
  r_nested: { en: 'has live child sessions', ru: 'есть живые дочерние сессии', de: 'hat aktive Untersitzungen', fr: 'a des sous-sessions actives', es: 'tiene subsesiones activas' },
  r_sign: { en: 'the intent waits for your sign-off', ru: 'intent ждёт подписи', de: 'Intent wartet auf deine Freigabe', fr: 'l’intent attend votre validation', es: 'el intent espera tu firma' },
  r_step: { en: (a: string) => `next step: ${a}`, ru: (a: string) => `следующий шаг: ${a}`, de: (a: string) => `nächster Schritt: ${a}`, fr: (a: string) => `étape suivante : ${a}`, es: (a: string) => `siguiente paso: ${a}` },
  r_git: { en: 'git did not answer', ru: 'git не ответил', de: 'git hat nicht geantwortet', fr: 'git n’a pas répondu', es: 'git no respondió' },
  // what a press does (actionName), a plan's status (statusName) and a verdict in words (verdictLine)
  act_implement: { en: 'Run the plan', ru: 'Выполнить план', de: 'Plan ausführen', fr: 'Exécuter le plan', es: 'Ejecutar el plan' },
  act_release: { en: 'Do the release steps', ru: 'Сделать шаги выпуска', de: 'Release-Schritte ausführen', fr: 'Faire les étapes de release', es: 'Hacer los pasos de release' },
  act_verify: { en: 'Check the work', ru: 'Проверить работу', de: 'Arbeit prüfen', fr: 'Vérifier le travail', es: 'Comprobar el trabajo' },
  act_check: { en: 'Check the plan', ru: 'Проверить план', de: 'Plan prüfen', fr: 'Vérifier le plan', es: 'Comprobar el plan' },
  act_sign: { en: 'Sign', ru: 'Подписать', de: 'Freigeben', fr: 'Signer', es: 'Firmar' },
  p_draft: { en: 'draft', ru: 'черновик', de: 'Entwurf', fr: 'brouillon', es: 'borrador' },
  p_approved: { en: 'approved', ru: 'одобрен', de: 'genehmigt', fr: 'approuvé', es: 'aprobado' },
  p_implementing: { en: 'implementing', ru: 'в работе', de: 'in Arbeit', fr: 'en cours', es: 'en curso' },
  p_verified: { en: 'verified', ru: 'проверен', de: 'geprüft', fr: 'vérifié', es: 'verificado' },
  p_abandoned: { en: 'abandoned', ru: 'отменён', de: 'verworfen', fr: 'abandonné', es: 'abandonado' },
  v_PASS: { en: 'everything is proven', ru: 'всё доказано', de: 'alles bewiesen', fr: 'tout est prouvé', es: 'todo está probado' },
  'v_PASS-UNPROVEN': { en: 'something is unproven', ru: 'есть недоказанное', de: 'nicht alles bewiesen', fr: 'tout n’est pas prouvé', es: 'hay algo sin probar' },
  v_FAIL: { en: 'there are errors', ru: 'есть ошибки', de: 'es gibt Fehler', fr: 'il y a des erreurs', es: 'hay errores' },
  notSent: { en: 'Not sent, press Enter', ru: 'Не отправилось, нажмите Enter', de: 'Nicht gesendet, drücke Enter', fr: 'Non envoyé, appuyez sur Entrée', es: 'No se envió, pulsa Enter' },
  // the sign-off line (acceptLine): what is not proven and what a signature does with it
  acceptWhy: {
    en: (n: number, list: string) => `Not proven: ${n} ${n === 1 ? 'item' : 'items'}: ${list}. If you sign, the task closes and this stays as debt.`,
    ru: (n: number, list: string) => `Не доказано ${n} ${n % 10 === 1 && n % 100 !== 11 ? 'пункт' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'пункта' : 'пунктов'}: ${list}. Подпишете — задача закроется, а это останется долгом.`,
    de: (n: number, list: string) => `Nicht bewiesen, ${n} ${n === 1 ? 'Punkt' : 'Punkte'}: ${list}. Mit deiner Freigabe wird die Aufgabe geschlossen, das bleibt als Schuld.`,
    fr: (n: number, list: string) => `Non prouvé, ${n} ${n === 1 ? 'point' : 'points'} : ${list}. Si vous signez, la tâche se ferme et cela reste une dette.`,
    es: (n: number, list: string) => `Sin probar, ${n} ${n === 1 ? 'punto' : 'puntos'}: ${list}. Si firmas, la tarea se cierra y esto queda como deuda.`,
  },
})

export type Strings = { [K in keyof typeof T]: (typeof T)[K]['en'] }
export const TABLE: Record<string, Row<unknown>> = T

export const strings = (lang: Lang): Strings =>
  Object.fromEntries(Object.entries(T).map(([k, row]) => [k, pick(row as Row<unknown>, lang)])) as Strings

const word = (t: Strings, key: string): string | undefined => {
  const s = (t as unknown as Record<string, unknown>)[key]
  return typeof s === 'string' ? s : undefined
}
// a status or a verdict nobody wrote words for is shown as it is
export const statusName = (t: Strings, status: string): string => word(t, `p_${status}`) ?? status
export const verdictLine = (t: Strings, verdict: string): string => {
  const words = word(t, `v_${verdict}`)
  return words ? `${verdict} — ${words}` : verdict
}

// The name of a button: what the command will do. A skill without a word here keeps its name; anything else is shown as
// it is. `planStatus`: of the plan the command works on — a verified plan's implement is its release steps.
export function actionName(t: Strings, cmd: string, planStatus?: string | null): string {
  if (cmd === '/sattva-status') return t.status
  const m = cmd.match(/^\/sattva:([a-z-]+)(?:\s+(\S+))?/)
  if (!m) return cmd
  const [, skill, first] = m
  if ((skill === 'verify' || skill === 'intent') && first === 'accept') return t.act_sign
  if (skill === 'implement') return planStatus === 'verified' ? t.act_release : t.act_implement
  return skill === 'verify' ? t.act_verify : skill === 'check' ? t.act_check : skill!
}

// The sign-off line is never longer than this: the names of the items give way, the count and the last sentence stay.
const ACCEPT_MAX = 160
const cut = (s: string, share: number): string => {
  if (s.length <= share) return s.replace(/\.+$/, '') // the sentence around it ends itself
  let head = s.slice(0, share - 1)
  const space = head.lastIndexOf(' ')
  if (space >= share / 2) head = head.slice(0, space)
  return `${head.replace(/[\s,;:.—–-]+$/, '')}…`
}
export function acceptLine(t: Strings, u: { n: number; items: string[] }): string {
  const items = u.items.slice(0, 2)
  const tail = u.n > items.length ? '; …' : ''
  const room = ACCEPT_MAX - t.acceptWhy(u.n, tail).length - 2 * (items.length - 1)
  const share = Math.floor(room / items.length)
  return t.acceptWhy(u.n, items.map((s) => cut(s, share)).join('; ') + tail)
}

// Claude Code's `language` setting is free text ("russian", "German"): its name or self-name, any case; else English.
const NAMES: Record<string, Lang> = {
  en: 'en', english: 'en',
  ru: 'ru', russian: 'ru', русский: 'ru',
  de: 'de', german: 'de', deutsch: 'de',
  fr: 'fr', french: 'fr', français: 'fr', francais: 'fr',
  es: 'es', spanish: 'es', español: 'es', espanol: 'es',
}
export const langFromText = (s: unknown): Lang => (typeof s === 'string' && NAMES[s.trim().toLowerCase()]) || 'en'

// The plugin's own option wins; `auto` (or anything else) follows Claude Code's setting.
export const pickLang = (option: unknown, setting: unknown): Lang =>
  (LANGS as readonly unknown[]).includes(option) ? (option as Lang) : langFromText(setting)
