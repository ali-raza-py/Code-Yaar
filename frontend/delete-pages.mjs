const TOKEN = 'cfoat_doCQSFaZUXMpZt14Dg3Y9mJi_6jWK3H7Dol3nJWs7yY.N5wk3RB3Tyr-3O-ENqcusdewTpZtYctw5Emivttx6ZE';
const ACCT = '83afe044507422fd3eaaf1f3be3c0de0';

function api(path, opts = {}) {
  return fetch('https://api.cloudflare.com/client/v4' + path, {
    headers: { Authorization: 'Bearer ' + TOKEN, ...opts.headers },
    ...opts,
  }).then(async (r) => {
    const body = await r.json().catch(() => ({}));
    return { ok: r.ok, status: r.status, body };
  });
}

(async () => {
  // List pages projects
  const list = await api('/accounts/' + ACCT + '/storage/kv/namespaces');
  console.log('list kv status:', list.status);

  // Actually list pages projects
  const pages = await api('/accounts/' + ACCT + '/projects/pages');
  console.log('pages projects status:', pages.status);
  if (pages.ok) {
    for (const p of pages.body.result || []) {
      console.log('PAGES PROJECT:', p.name, '|', p.production_deployment?.production_hostname || '(no hostname)');
      if (p.name === 'code-yaar') {
        const del = await api('/accounts/' + ACCT + '/projects/pages/' + p.id, { method: 'DELETE' });
        console.log('DELETE', p.name, ':', del.status, JSON.stringify(del.body));
      }
    }
  }
})();