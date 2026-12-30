// Notifiche degli altri giochi di lucatorre.it (tabelle push_giochi: vedi
// supabase/giochi.sql nel repository del sito). Senza --manda è una prova a vuoto.
const URL = process.env.SUPABASE_URL;
const SERVIZIO = process.env.SUPABASE_SERVICE_ROLE;
const MANDA = process.argv.includes('--manda');
const NOMI = { sponda: 'Sponda!', gattoku: 'Gattoku', snaky: 'Snaky', capocciate: 'Capocciate!',
  apposto: 'Tutto a Posto', sgombero: 'Sgombero!', alambicco: 'Alambicco', acchiappaluci: 'Acchiappaluci', pagoda: 'Pagoda', palazzo: '\'O Palazzo', eroi: 'Eroi \'e Napule', chiorma: '\'A Chiorma', fortino: '\'O Fortino', raggi: 'Raggi!', curtile: '\'O Curtile', vruco: '\'O Vruco' };
const INVITI = {
  sponda: 'C\'è un tavolo che non hai ancora risolto.',
  gattoku: 'Ci sono gatti ancora nascosti.',
  snaky: 'Le mele del giardino ti aspettano.',
  capocciate: 'C\'è un avversario che aspetta la rivincita.',
  apposto: 'C\'è una stanza ancora in disordine.',
  sgombero: 'C\'è un magazzino ancora da sgomberare.',
  alambicco: 'Le pozioni aspettano di essere travasate.',
  acchiappaluci: 'Qualche lucina è scappata di nuovo.',
  palazzo: 'La gru è ferma: c\'è un palazzo da finire.',
  chiorma: 'La chiorma aspetta il tuo ordine.',
  fortino: 'I nemici sono alle porte del villaggio.',
  raggi: 'Le lucine volanti sono tornate.',
  curtile: 'Nel cortile c\'è un percorso da finire.',
  vruco: '\'O vruco ha di nuovo fame.',
  eroi: 'Il quartiere ha bisogno di un eroe.',
  pagoda: 'C\'è un tavolo di tessere che ti aspetta.',
};
const ORA = 3600 * 1000;

const testa = { apikey: SERVIZIO, Authorization: `Bearer ${SERVIZIO}`, 'Content-Type': 'application/json' };
async function api(percorso, opzioni = {}) {
  const r = await fetch(`${URL}/rest/v1/${percorso}`, { ...opzioni, headers: { ...testa, ...opzioni.headers } });
  if (!r.ok) throw new Error(`${percorso}: HTTP ${r.status} ${await r.text()}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}

const oraItaliana = Number(new Intl.DateTimeFormat('it-IT', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Europe/Rome' }).format(new Date()));

let webpush;
if (MANDA) {
  webpush = (await import('web-push')).default;
  webpush.setVapidDetails(process.env.VAPID_SUBJECT, process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
}

for (const [gioco, nome] of Object.entries(NOMI)) {
  if (oraItaliana >= 23 || oraItaliana < 8) break;
  const classifica = await api('rpc/classifica_gioco', { method: 'POST', body: JSON.stringify({ p_gioco: gioco, p_limit: 1000 }) });
  const [iscrizioni, stati, livelli] = await Promise.all([
    api(`push_giochi?gioco=eq.${gioco}`),
    api(`push_giochi_stato?gioco=eq.${gioco}`),
    api(`livelli?gioco=eq.${gioco}&select=user_id,quando`),
  ]);
  for (const utente of new Set(iscrizioni.map((i) => i.user_id))) {
    const riga = classifica.find((c) => c.user_id === utente);
    const prima = stati.find((s) => s.user_id === utente) || {};
    const daInvio = prima.ultima_inviata ? Date.now() - Date.parse(prima.ultima_inviata) : Infinity;
    const ultima = Math.max(0, ...livelli.filter((l) => l.user_id === utente).map((l) => Date.parse(l.quando)));
    let messaggio = null;
    if (riga && prima.posizione && riga.pos > prima.posizione && daInvio >= 6 * ORA) {
      const sopra = classifica.find((c) => c.pos === riga.pos - 1);
      messaggio = { titolo: 'Ti hanno superato', testo: `${sopra.nickname} ti ha passato: sei ${riga.pos}° in classifica.`, tipo: 'superato' };
    } else if (ultima && Date.now() - ultima >= 72 * ORA && daInvio >= 7 * 24 * ORA) {
      messaggio = { titolo: `${nome} ti aspetta`, testo: INVITI[gioco], tipo: 'inattivo' };
    }
    if (messaggio) console.log(`${gioco} → ${messaggio.tipo}: ${messaggio.testo}`);
    if (!MANDA) continue;
    let inviata = false;
    for (const i of messaggio ? iscrizioni.filter((x) => x.user_id === utente) : []) {
      try {
        await webpush.sendNotification({ endpoint: i.endpoint, keys: { p256dh: i.p256dh, auth: i.auth } }, JSON.stringify(messaggio));
        inviata = true;
      } catch (e) {
        if (e.statusCode === 404 || e.statusCode === 410)
          await api(`push_giochi?endpoint=eq.${encodeURIComponent(i.endpoint)}`, { method: 'DELETE' });
        else console.error(`errore di invio: ${e.statusCode || ''} ${e.message}`);
      }
    }
    await api('push_giochi_stato', {
      method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' },
      body: JSON.stringify({ user_id: utente, gioco, posizione: riga ? riga.pos : null,
        ultima_inviata: inviata ? new Date().toISOString() : prima.ultima_inviata || null }),
    });
  }
}
