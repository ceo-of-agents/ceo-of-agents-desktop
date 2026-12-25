// Sample chat for the timeline scenes: a chief of staff chat of one invented product team, spread over three months, in English and in Italian.
// Everything is made up. "Today" is fixed (`TIMELINE_NOW`); the harness fakes the page clock with it, so the scenes never change from one run to the next.
import type { BackfillChapter, ChaptersInfo, ThreadCard } from '../../src/shared/chapters';
import type { ThreadEntry } from '../../src/shared/types';

/** The page clock of every timeline scene (local time). A Thursday. */
export const TIMELINE_NOW = '2026-12-10T15:00:00';

type Lang = 'en' | 'it';

interface Topic {
  slug: string;
  title: Record<Lang, string>;
  /** First and last day the topic has messages (YYYY-MM-DD). */
  start: string;
  end: string;
  note: Record<Lang, string>;
}

const T = (slug: string, en: string, it: string, start: string, end: string, noteEn: string, noteIt: string): Topic => ({
  slug, title: { en, it }, start, end, note: { en: noteEn, it: noteIt },
});

const TOPICS: Topic[] = [
  T('product-name', 'Product name', 'Nome del prodotto', '2026-09-07', '2026-09-14',
    'Three names are left on the shortlist. All three are free as a domain and none clashes with a known brand.', 'Restano tre nomi nella rosa. Il dominio è libero per tutti e nessuno somiglia a un marchio noto.'),
  T('graphics-quote', 'Quote from the graphics studio', 'Preventivo dello studio grafico', '2026-09-08', '2026-09-18',
    'The studio quoted a fixed fee for the logo and the first set of screens. The delivery date is the end of the month.', 'Lo studio ha chiesto un compenso fisso per il logo e le prime schermate. La consegna è a fine mese.'),
  T('backend-stack', 'Backend stack', 'Stack per il backend', '2026-09-10', '2026-09-17',
    'A managed database and one small API service cover everything the beta needs. Nothing exotic.', 'Un database gestito e un piccolo servizio API coprono tutto quello che serve alla beta. Niente di esotico.'),
  T('invoicing', 'Business account and invoicing', 'Conto aziendale e fatturazione', '2026-09-14', '2026-09-23',
    'The business account is open. Invoices go out from the accounting tool, one template for every customer.', 'Il conto aziendale è aperto. Le fatture partono dal gestionale, con un modello solo per tutti.'),
  T('user-interviews', 'Five user interviews', 'Cinque interviste con utenti', '2026-09-14', '2026-09-29',
    'Five people booked. The common complaint is the time it takes to find an old note, which is why search comes first in the beta.', 'Cinque persone prenotate. Il lamento comune è il tempo per ritrovare una nota, perciò la ricerca viene prima nella beta.'),
  T('beta-calendar', 'Beta calendar', 'Calendario della beta', '2026-09-21', '2026-09-30',
    'The beta opens on the first Monday of October and runs for four weeks, with a review at the end of each week.', 'La beta apre il primo lunedì di ottobre e dura quattro settimane, con una verifica a fine settimana.'),
  T('beta-price', 'Beta price', 'Prezzo della beta', '2026-10-01', '2026-10-05',
    'The beta is free for the first month. After that, a flat monthly price with no tiers, so nobody has to choose a plan.', 'La beta è gratuita il primo mese. Poi un prezzo mensile unico, senza livelli, così nessuno deve scegliere un piano.'),
  T('hire-designer', 'Hiring a designer', 'Assumere un designer', '2026-10-01', '2026-10-08',
    'Six profiles came in. Two have shipped a mobile app before, and those two are worth a call this week.', 'Sono arrivati sei profili. Due hanno già pubblicato un\'app mobile, e vale la pena sentirli questa settimana.'),
  T('landing-structure', 'Landing page structure', 'Struttura della landing page', '2026-10-05', '2026-10-14',
    'One screen of promise, one of proof, one price block. The beta sign-up form sits at the top and again at the bottom.', 'Una schermata di promessa, una di prove, un blocco prezzo. Il modulo per la beta sta in alto e di nuovo in fondo.'),
  T('privacy-cookies', 'Privacy and cookies for the beta', 'Privacy e cookie per la beta', '2026-10-07', '2026-10-16',
    'The beta site needs a short privacy notice and a cookie banner. A reviewer should read both before they go live.', 'Il sito della beta ha bisogno di un\'informativa breve e di un banner per i cookie. Vanno riletti prima della pubblicazione.'),
  T('pilot-customer', 'First pilot customer', 'Primo cliente pilota', '2026-10-12', '2026-10-23',
    'A small clinic agreed to try the app for two months in exchange for direct support. They start after the beta review.', 'Un piccolo studio ha accettato di provare l\'app per due mesi in cambio di assistenza diretta. Parte dopo la verifica della beta.'),
  T('ad-budget', 'Ad budget through December', 'Budget pubblicità fino a dicembre', '2026-10-14', '2026-10-27',
    'A small monthly budget, split between two channels, with a hard stop if the cost per sign-up passes the limit.', 'Un piccolo budget mensile su due canali, con stop netto se il costo per iscrizione supera il limite.'),
  T('support-tool', 'Customer support tool', 'Strumento per il supporto clienti', '2026-10-19', '2026-10-26',
    'A shared inbox is enough for now. Replies within one working day, answers saved as snippets.', 'Per ora basta una casella condivisa. Risposte entro un giorno lavorativo, risposte tipo salvate come frammenti.'),
  T('site-launch', 'Site launch', 'Lancio del sito', '2026-11-02', '2026-11-24',
    'The site is ready except for the pricing page. Launch is set for a Tuesday, with the newsletter going out the same morning.', 'Il sito è pronto tranne la pagina dei prezzi. Il lancio è fissato di martedì, con la newsletter lo stesso mattino.'),
  T('designer-interviews', 'Designer interviews', 'Colloqui con i designer', '2026-11-03', '2026-11-19',
    'Two calls done. Both candidates liked the product but one asked for a four-day week, which we can offer.', 'Due colloqui fatti. Il prodotto è piaciuto a entrambi, ma uno chiede la settimana corta, che possiamo offrire.'),
  T('trial-length', 'Free trial length', 'Durata della prova gratuita', '2026-11-04', '2026-11-12',
    'Most beta testers decided in the first week. A shorter trial would not lose many of them, but 30 days is easier to explain.', 'La maggior parte dei tester della beta ha deciso nella prima settimana. Una prova più breve ne perderebbe pochi, ma 30 giorni è più facile da spiegare.'),
  T('sync-bug', 'Sync bug', 'Bug di sincronizzazione', '2026-11-06', '2026-11-17',
    'Notes edited on two devices at once could lose a paragraph. The fix keeps both versions and asks which one to keep.', 'Le note modificate su due dispositivi insieme potevano perdere un paragrafo. La correzione tiene entrambe le versioni e chiede quale conservare.'),
  T('app-icon', 'App icon', 'Icona dell\'app', '2026-11-09', '2026-11-13',
    'Two icon options, one with the letter and one with a shape. The shape stays readable at the smallest size.', 'Due icone: una con la lettera, una con una forma. La forma resta leggibile alla dimensione minima.'),
  T('first-screen', 'First screen after sign-up', 'Prima schermata dopo l\'iscrizione', '2026-11-09', '2026-11-14',
    'Show one empty note with a hint, not a tour. Beta testers who saw a tour closed the app more often.', 'Mostrare una nota vuota con un suggerimento, non un tour. I tester della beta che hanno visto il tour chiudevano di più l\'app.'),
  T('newsletter', 'Monthly newsletter', 'Newsletter mensile', '2026-11-10', '2026-11-26',
    'One short email a month: what changed, one tip, one question for the readers. Sent on the first Tuesday.', 'Una mail breve al mese: cosa è cambiato, un consiglio, una domanda ai lettori. Parte il primo martedì.'),
  T('pdf-export', 'Exporting notes to PDF', 'Esportare le note in PDF', '2026-11-10', '2026-11-13',
    'Export works for one note at a time. A whole notebook can wait until after the launch.', 'L\'esportazione funziona una nota alla volta. Un intero quaderno può aspettare dopo il lancio.'),
  T('support-hours', 'Support hours', 'Orari dell\'assistenza', '2026-11-11', '2026-11-13',
    'Weekdays, nine to five. Outside those hours the auto-reply says when to expect an answer.', 'Giorni feriali, dalle nove alle diciassette. Fuori orario la risposta automatica dice quando aspettarsi una risposta.'),
  T('student-discount', 'Student discount', 'Sconto per studenti', '2026-11-11', '2026-11-14',
    'Half price with a school email address. Checked once a year, no documents to upload.', 'Metà prezzo con un indirizzo email scolastico. Controllo una volta l\'anno, nessun documento da caricare.'),
  T('email-domain', 'Email on the product domain', 'Email con il dominio del prodotto', '2026-11-12', '2026-11-14',
    'Addresses for support and for billing, both forwarded to the shared inbox. DNS records are the only open step.', 'Indirizzi per assistenza e fatturazione, entrambi inoltrati alla casella condivisa. Restano solo i record DNS.'),
  T('beta-reviews', 'Beta tester reviews', 'Recensioni dei beta tester', '2026-11-12', '2026-11-14',
    'Eleven reviews so far, mostly about speed. Three testers agreed to be quoted on the site.', 'Undici recensioni finora, soprattutto sulla velocità. Tre tester hanno accettato di essere citati sul sito.'),
  T('press-kit', 'Press kit', 'Cartella stampa', '2026-11-13', '2026-11-14',
    'Logo files, three screenshots and a one-paragraph description in a single download.', 'File del logo, tre schermate e una descrizione di un paragrafo in un unico download.'),
  T('pilot-contract', 'Contract with the pilot customer', 'Contratto con il cliente pilota', '2026-11-16', '2026-11-27',
    'A two-page agreement: scope, price after the pilot, and how either side can stop. A reviewer should read it before it is sent.', 'Un accordo di due pagine: ambito, prezzo dopo il pilota e come ciascuna parte può recedere. Va riletto prima dell\'invio.'),
  T('year-end', 'Year-end close with the accountant', 'Chiusura dell\'anno con il commercialista', '2026-12-01', '2026-12-04',
    'Invoices and receipts are in one folder. The accountant needs them by the 15th, and the beta income counts as the first revenue.', 'Fatture e ricevute sono in una cartella. Il commercialista le vuole entro il 15, e gli incassi della beta contano come primo ricavo.'),
  T('app-delay', 'Mobile app delay', 'Ritardo dell\'app mobile', '2026-12-01', '2026-12-05',
    'The store review takes a week longer than planned. The web app stays the main way in until the end of the month.', 'La revisione dello store richiede una settimana in più del previsto. L\'app web resta l\'accesso principale fino a fine mese.'),
  T('trade-fair', 'February trade fair', 'Fiera di febbraio', '2026-12-02', '2026-12-05',
    'A small shared stand is possible, but the deadline to book is the 20th. Worth deciding before the holidays.', 'È possibile uno stand piccolo condiviso, ma la scadenza per prenotare è il 20. Meglio decidere prima delle feste.'),
  T('designer-offer', 'Offer to the designer', 'Offerta al designer', '2026-12-07', '2026-12-09',
    'The offer is drafted: salary, a four-day week and a start date in January. Waiting for your go.', 'L\'offerta è pronta: stipendio, settimana corta e inizio a gennaio. Aspetto il tuo via libera.'),
  T('q1-plan', 'First-quarter plan', 'Piano del primo trimestre', '2026-12-07', '2026-12-10',
    'Three goals: a stable web app, the mobile release, and ten paying customers. Everything else waits.', 'Tre obiettivi: un\'app web stabile, il rilascio mobile e dieci clienti paganti. Tutto il resto aspetta.'),
  T('trial-14-30', 'Free trial: 14 or 30 days', 'Prova gratuita: 14 o 30 giorni', '2026-12-08', '2026-12-10',
    'Back to the trial question with the beta numbers in hand: 30 days keeps more people, 14 days brings the first payment sooner.', 'Torno sulla prova gratuita con i numeri della beta: 30 giorni trattiene più persone, 14 giorni anticipa il primo pagamento.'),
];

// One status line per topic that has one. `asOf` before the topic's last day makes the line stale.
const LINES: Array<{ slug: string; en: string; it: string; asOf: string; from: 'card' | 'backfill'; resumedFrom?: string }> = [
  { slug: 'trial-14-30', en: 'You lean towards 30 days; the cost of the longer trial is still to be worked out.', it: 'Pendi per 30 giorni; il costo della prova più lunga è ancora da calcolare.', asOf: '2026-12-10', from: 'card', resumedFrom: 'trial-length' },
  { slug: 'q1-plan', en: 'Three goals agreed; the date of the first review is open.', it: 'Tre obiettivi concordati; manca la data della prima verifica.', asOf: '2026-12-10', from: 'card' },
  { slug: 'designer-offer', en: 'Offer ready; it goes out as soon as you approve it.', it: 'Offerta pronta; parte appena la approvi.', asOf: '2026-12-09', from: 'card' },
  { slug: 'trade-fair', en: 'Booking closes on the 20th; the shared stand costs about a third of a full one.', it: 'Le prenotazioni chiudono il 20; lo stand condiviso costa circa un terzo di uno intero.', asOf: '2026-12-05', from: 'card' },
  { slug: 'app-delay', en: 'Store review expected in a week; the web app carries the launch.', it: 'Revisione dello store attesa tra una settimana; il lancio regge sull\'app web.', asOf: '2026-12-03', from: 'card' },
  { slug: 'pilot-contract', en: 'Draft sent to the clinic, waiting for their notes.', it: 'Bozza inviata allo studio, in attesa delle loro note.', asOf: '2026-11-27', from: 'card', resumedFrom: 'pilot-customer' },
  { slug: 'newsletter', en: 'First issue sent; the second is half written.', it: 'Primo numero inviato; il secondo è a metà.', asOf: '2026-11-26', from: 'card' },
  { slug: 'site-launch', en: 'Site live since the 24th; the pricing page is the last open piece.', it: 'Sito online dal 24; la pagina dei prezzi è l\'ultimo pezzo aperto.', asOf: '2026-11-24', from: 'card' },
  { slug: 'sync-bug', en: 'Fix is in the test build; two testers still to confirm.', it: 'La correzione è nella build di prova; due tester devono ancora confermare.', asOf: '2026-11-12', from: 'card' },
  { slug: 'trial-length', en: 'Thirty days wins on clarity, fourteen on speed to first payment.', it: 'Trenta giorni vince in chiarezza, quattordici in rapidità del primo pagamento.', asOf: '2026-11-10', from: 'card' },
  { slug: 'ad-budget', en: 'Budget set; the first campaign stopped early when the cost per sign-up rose.', it: 'Budget fissato; la prima campagna si è fermata presto perché il costo per iscrizione è salito.', asOf: '2026-10-20', from: 'backfill' },
  { slug: 'pilot-customer', en: 'The clinic starts after the beta review.', it: 'Lo studio parte dopo la verifica della beta.', asOf: '2026-10-23', from: 'backfill' },
  { slug: 'beta-price', en: 'Free for a month, then one flat monthly price.', it: 'Gratis per un mese, poi un unico prezzo mensile.', asOf: '2026-10-05', from: 'backfill' },
  { slug: 'user-interviews', en: 'Five interviews done; search matters most to everyone.', it: 'Cinque interviste fatte; la ricerca conta di più per tutti.', asOf: '2026-09-29', from: 'backfill' },
  { slug: 'product-name', en: 'Three names left, all with a free domain.', it: 'Restano tre nomi, tutti con dominio libero.', asOf: '2026-09-14', from: 'backfill' },
];

/** Period summaries (schema periods/1): written for the closed months and last week, none for September (the app composes that one). */
const SUMMARIES = {
  '2026-11': {
    en: 'The site went live, the sync bug was fixed and the pilot contract went out; the trial length stayed open.',
    it: 'Il sito è andato online, il bug di sincronizzazione è stato corretto e il contratto pilota è partito; la durata della prova è rimasta aperta.',
  },
  '2026-10': {
    en: 'Price and landing page settled for the beta, the first pilot customer agreed, ad budget set.',
    it: 'Prezzo e landing page fissati per la beta, primo cliente pilota d\'accordo, budget pubblicità deciso.',
  },
  '2026-W49': {
    en: 'The accountant has the year-end papers; the mobile app slipped by a week and the fair needs a decision.',
    it: 'Il commercialista ha le carte di fine anno; l\'app mobile slitta di una settimana e per la fiera serve una decisione.',
  },
} as const;

const iso = (day: string, minutes: number): string => new Date(`${day}T${String(9 + Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}:00`).toISOString();

export interface TimelineSample {
  entries: ThreadEntry[];
  chapters: ChaptersInfo;
}

/** The chat log and the chapter data of the sample, in one language. */
export function timelineSample(lang: Lang): TimelineSample {
  const asks: Record<Lang, [(title: string) => string, (title: string) => string]> = {
    en: [(x) => `Where are we on "${x}"?`, (x) => `Any news on "${x}"?`],
    it: [(x) => `A che punto siamo con "${x}"?`, (x) => `Novità su "${x}"?`],
  };
  const back: Record<Lang, string> = { en: 'Picking this up again.', it: 'Riprendo questo punto.' };
  const ack: Record<Lang, string> = { en: 'Noted. I will keep this in the plan.', it: 'Preso nota. Lo tengo nel piano.' };

  // One event per first and last day of a topic, in date order; ties go start before end, then by list order.
  const events = TOPICS.flatMap((t, i) => [{ t, i, day: t.start, kind: 0 }, { t, i, day: t.end, kind: 1 }]).sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.kind - b.kind || a.i - b.i));
  const entries: ThreadEntry[] = [];
  const perDay = new Map<string, number>();
  const seen = new Set<string>();
  let n = 0;
  for (const e of events) {
    const k = perDay.get(e.day) ?? 0;
    perDay.set(e.day, k + 1);
    const base = k * 12;
    const title = e.t.title[lang];
    const first = !seen.has(e.t.slug);
    seen.add(e.t.slug);
    const add = (kind: 'user' | 'assistant', text: string, min: number) => {
      n += 1;
      entries.push({ id: `s${n}`, kind, author: kind === 'user' ? 'You' : 'Ada', text, time: iso(e.day, base + min) });
    };
    add('assistant', `[${title}](coa:chapter/${e.t.slug})\n\n${first ? e.t.note[lang] : `${back[lang]} ${e.t.note[lang]}`}`, 0);
    add('user', asks[lang][first ? 0 : 1](title), 2);
    add('assistant', ack[lang], 3);
  }

  const cards: ThreadCard[] = [];
  const backfillChapters: BackfillChapter[] = [];
  for (const l of LINES) {
    const topic = TOPICS.find((t) => t.slug === l.slug);
    if (!topic) continue;
    const startEntryId = entries.find((x) => x.text.startsWith(`[${topic.title[lang]}](`))?.id ?? 's1';
    if (l.from === 'card') {
      cards.push({
        slug: l.slug, title: topic.title[lang], schema: 'thread/2', theme: '', opened: topic.start, updated: topic.end, source: 'chat', summary: '', whereItStands: '', stillOpen: [], branches: '', links: [], words: 0, problems: [],
        line: l[lang], lineAsOf: l.asOf, ...(l.resumedFrom ? { resumedFrom: l.resumedFrom } : {}),
      });
    } else {
      backfillChapters.push({ slug: l.slug, title: topic.title[lang], startEntryId, line: l[lang], lineAsOf: l.asOf, source: 'backfill' });
    }
  }
  const summaries = Object.fromEntries(Object.entries(SUMMARIES).map(([key, v]) => [key, { text: v[lang], written: key === '2026-W49' ? '2026-12-07' : key === '2026-11' ? '2026-12-01' : '2026-11-03' }]));
  const chapters: ChaptersInfo = {
    cards, backfillChapters,
    backfill: { status: 'none', mode: 'find', cap: '30d', fromEntryId: null, cursorEntryId: null, chunksDone: 0, chunksTotal: 0, startedAt: null, finishedAt: null, error: null },
    dismissed: true,
    periods: { summaries, problems: [] },
  };
  return { entries, chapters };
}

// ---------- the topic action scenes: the same sample plus a few topics of their own (the scenes above keep their data) ----------

// Both are as long as a chapter marker allows (80 characters at most).
export const LONG_TITLE = 'Moving the support mailbox, billing address and old exports to the new workspace';
const LONG_NOTE_TITLE = 'Which old notes, photos and attachments come over when a tester joins us again';

/** The sample with: a long title this week, one in the week of 9 November, and "Office move", a topic with a card and no message. */
export function topicActionsSample(): TimelineSample {
  const { entries, chapters } = timelineSample('en');
  const say = (id: string, day: string, minutes: number, text: string): ThreadEntry => ({ id, kind: 'assistant', author: 'Ada', text, time: iso(day, minutes) });
  const added = [
    say('x-notes', '2026-11-14', 500, `[${LONG_NOTE_TITLE}](coa:chapter/old-notes)\n\nOnly the notes of the last year come over; the rest stays in the export.`),
    say('x-move', '2026-12-10', 240, `[${LONG_TITLE}](coa:chapter/account-move)\n\nThe inbox moves first, the billing address after the next invoice run.`),
  ];
  const card = (slug: string, title: string, day: string, line: string, resumedFrom?: string): ThreadCard => ({
    slug, title, schema: 'thread/2', theme: '', opened: day, updated: day, source: 'chat', summary: `${title}: notes of the last talk.`, whereItStands: line, stillOpen: ['Pick a date.'], branches: '', links: [], words: 40, problems: [], line, lineAsOf: day, ...(resumedFrom ? { resumedFrom } : {}),
  });
  return {
    entries: [...entries, ...added].sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0)),
    chapters: {
      ...chapters,
      cards: [
        ...chapters.cards,
        card('office-move', 'Office move', '2026-12-09', 'Waiting for the new lease.'),
        card('account-move', LONG_TITLE, '2026-12-10', 'The inbox moves first; the billing address is still open.', 'office-move'),
        card('old-notes', LONG_NOTE_TITLE, '2026-11-14', 'One year of notes comes over.'),
      ],
    },
  };
}

/** The same, ending with a reply that names topics inside sentences and in a list. */
export function topicLinksSample(): TimelineSample {
  const sample = topicActionsSample();
  const text = [
    'We settled the [Beta price](coa:chapter/beta-price) before anyone wrote the [Landing page structure](coa:chapter/landing-structure), so the price block follows it.',
    `The [Office move](coa:chapter/office-move) has no messages here, the [Old budget](coa:chapter/old-budget) is not a topic I know, and [${LONG_TITLE}](coa:chapter/account-move) is the one to plan next.`,
    'Still open:\n\n- The [Sync bug](coa:chapter/sync-bug) needs two testers to confirm.\n- The offer in [Offer to the designer](coa:chapter/designer-offer) waits for your go.\n- A plain item with no topic, for the line height.',
  ].join('\n\n');
  return { ...sample, entries: [...sample.entries, { id: 'x-links', kind: 'assistant', author: 'Ada', text, time: iso('2026-12-10', 320) }] };
}

/** A short chat with no topic at all. */
export function noTopicsSample(): TimelineSample {
  const { chapters } = timelineSample('en');
  return {
    entries: [
      { id: 'n1', kind: 'user', author: 'You', text: 'Can you look at the export button?', time: iso('2026-12-10', 200) },
      { id: 'n2', kind: 'assistant', author: 'Ada', text: 'Yes. I will ask Max to check it today.', time: iso('2026-12-10', 202) },
    ],
    chapters: { ...chapters, cards: [], backfillChapters: [], periods: { summaries: {}, problems: [] } },
  };
}
