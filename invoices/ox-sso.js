/* Project Reporting → Invoice Approvals: no second sign-in.
   Inside Project Reporting's Invoice approvals tab (website or desktop app), Invoice Approvals uses the Project Reporting login instead of
   its own, when all of these hold:
     - the Project Reporting account is an @oxfordgroup.com.au email (Invoice Approvals' database only lets those in), and
     - Invoice Approvals' Supabase trusts Project Reporting's logins (once, in its dashboard: Authentication → Third-Party Auth →
       Add provider → Custom OIDC, issuer https://pcwhvtpfaszllauhbchp.supabase.co/auth/v1).
   Otherwise (opened on its own, another account, or not set up yet) its usual sign-in shows, exactly as before.
   Loaded right after lib/supabase.min.js; it only changes what createClient returns for Invoice Approvals' own database. Kept in
   Project Reporting's repository (tools/ia-sso.js) and added to each copy of Invoice Approvals by tools/ia_sync.py. */
(function () {
  const lib = window.supabase; if (!lib || typeof lib.createClient !== 'function') return;
  let PR = null; try { if (window.parent !== window && window.parent.__sb && window.parent.__sb.auth && typeof window.parent.__sb.auth.getSession === 'function') PR = window.parent.__sb; } catch (e) { /* not Project Reporting's page */ }
  if (!PR) return;
  const STAFF = /@oxfordgroup\.com\.au$/i;
  const prSession = async () => { try { const { data } = await PR.auth.getSession(); return (data && data.session) || null; } catch (e) { return null; } };
  const orig = lib.createClient.bind(lib);
  lib.createClient = function (url, key, opts) {
    const cfg = window.OXF_CONFIG || {};
    if (!cfg.url || url !== cfg.url) return orig(url, key, opts);
    const own = orig(url, key, opts);                       // its usual sign-in, used unless the Project Reporting login works
    let viaPR = null, mode = '', deciding = null;
    const decide = () => deciding || (deciding = (async () => {
      const s = await prSession(); const email = String((s && s.user && s.user.email) || '');
      if (s && STAFF.test(email)) {
        try {
          viaPR = orig(url, key, { accessToken: async () => { const t = await prSession(); return t ? t.access_token : null; } });
          const r = await viaPR.from('docs').select('path').limit(1);
          if (!r.error) { mode = 'pr'; document.documentElement.classList.add('ox-sso'); window.__oxSso = { email }; return; }
          console.info('Invoice Approvals: Project Reporting login not accepted yet (' + (r.error.message || r.error.code || 'error') + '); using its own sign-in.');
        } catch (e) { console.info('Invoice Approvals: Project Reporting login not used:', e); }
      }
      mode = 'own';
    })());
    const ownAuth = () => own.auth;
    const auth = new Proxy({}, {
      get(_, k) {
        if (k === 'getSession') return async () => { await decide(); if (mode !== 'pr') return ownAuth().getSession(); const s = await prSession(); return { data: { session: s }, error: null }; };
        if (k === 'onAuthStateChange') return (cb) => mode === 'pr' ? { data: { subscription: { unsubscribe() {} } } } : ownAuth().onAuthStateChange(cb);
        if (k === 'signOut') return async () => mode === 'pr' ? { error: null } : ownAuth().signOut();
        const a = ownAuth(); const v = a[k]; return typeof v === 'function' ? v.bind(a) : v;
      }
    });
    return new Proxy(own, {
      get(t, k) {
        if (k === 'auth') return auth;
        const c = mode === 'pr' ? viaPR : own; const v = c[k]; return typeof v === 'function' ? v.bind(c) : v;
      }
    });
  };
  // signed in through Project Reporting: signing out happens there, so this page's Sign out button isn't shown
  const st = document.createElement('style'); st.textContent = 'html.ox-sso #signout{display:none!important}'; (document.head || document.documentElement).appendChild(st);
})();
