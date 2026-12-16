/**
 * graip wisp helper
 *
 * Every proxied request goes through the libcurl transport, which tunnels all
 * traffic over a single wisp WebSocket server. When that server is unreachable
 * libcurl aborts the socket and rejects with:
 *
 *   TypeError: Request failed with error code 7: Could not connect to server
 *
 * (curl error 7 == CURLE_COULDNT_CONNECT, thrown from the transport's request()).
 *
 * This module owns everything about picking a wisp server that actually answers, so
 * callers never hand libcurl a dead endpoint:
 *
 *   - normalizes/validates whatever is in localStorage (libcurl throws a hard
 *     TypeError on a URL without a trailing slash or a non-ws:// scheme)
 *   - health checks a server with a real wisp handshake (the connection only counts
 *     as usable once the server sends its first packet, which is exactly what
 *     libcurl's WispConnection waits for)
 *   - fails over to the next server in the pool automatically and remembers the
 *     winner, so a dead default no longer bricks the whole browser
 */
(function (global) {
  "use strict";

  const POOL_CONCURRENCY = 8;   // parallel probes in the fallback pool
  const POOL_BUDGET_MS = 20000; // total time the pool may run before it gives up

  /**
   * Fallback pool, tried in order when the configured server does not answer.
   *
   * Order matters: this is the order servers get probed in. Servers that answered
   * with a Wisp v1 handshake (2026-12-14) come first, then the other candidates
   * that answered that check, then the candidates that did not answer from the
   * test host (kept last, since they may be blocked on some networks). Every entry
   * is a *candidate*: a server is only used after it answered a real Wisp handshake.
   */
  const PRESETS = [
    // Answered the Wisp v1 handshake on 2026-12-14. Mercury is the default.
    { id: "Mercury", name: "Mercury (public demo)", url: "wss://wisp.mercurywork.shop/" },
    { id: "Definitely Science 1", name: "Definitely Science 1", url: "wss://definitelyscience.com/wisp/" },
    { id: "Definitely Science 4", name: "Definitely Science 4", url: "wss://lichology.com/wisp/" },
    { id: "Definitely Science 3", name: "Definitely Science 3", url: "wss://mages.io/wisp/" },
    { id: "Terbium 1", name: "Terbium 1", url: "wss://wisp.terbiumon.top/wisp/" },
    { id: "WebMC", name: "WebMC", url: "wss://wisp.webmc.fun/" },

    // Answered the Wisp v1 handshake on 2026-12-14.
    { id: "55gms.com", name: "55gms.com", url: "wss://55gms.com/wisp/" },
    { id: "8080.testserver.vanilliaruntime.portal-network.com", name: "8080.testserver.vanilliaruntime.portal-network.com", url: "wss://8080.testserver.vanilliaruntime.portal-network.com/wisp/" },
    { id: "admin.proxy.hydrovolter.com", name: "admin.proxy.hydrovolter.com", url: "wss://admin.proxy.hydrovolter.com/scramjet/wisp/" },
    { id: "app-dry-waterfall-5636.fly.dev", name: "app-dry-waterfall-5636.fly.dev", url: "wss://app-dry-waterfall-5636.fly.dev/wisp/" },
    { id: "arsenic.smartfoloo.space", name: "arsenic.smartfoloo.space", url: "wss://arsenic.smartfoloo.space/wisp/" },
    { id: "athollcottage.com", name: "athollcottage.com", url: "wss://athollcottage.com/connection/" },
    { id: "Bare Server (Fly.io)", name: "Bare Server (Fly.io)", url: "wss://bare-server.fly.dev/wisp/" },
    { id: "BrowserJS (Railway)", name: "BrowserJS (Railway)", url: "wss://browserjs-production.up.railway.app/wisp/" },
    { id: "businessschool.cc", name: "businessschool.cc", url: "wss://businessschool.cc/wisp/" },
    { id: "cirrusbk6l.planet35.com", name: "cirrusbk6l.planet35.com", url: "wss://cirrusbk6l.planet35.com/w/" },
    { id: "code.rishwanth.dev", name: "code.rishwanth.dev", url: "wss://code.rishwanth.dev/wisp/" },
    { id: "crypto-college.cc", name: "crypto-college.cc", url: "wss://crypto-college.cc/wisp/" },
    { id: "cyberacademy.forwarder-soft.com", name: "cyberacademy.forwarder-soft.com", url: "wss://cyberacademy.forwarder-soft.com/wisp/" },
    { id: "daydreamx.pro", name: "daydreamx.pro", url: "wss://daydreamx.pro/wisp/" },
    { id: "drifttt82.chickenkiller.com", name: "drifttt82.chickenkiller.com", url: "wss://drifttt82.chickenkiller.com/w/" },
    { id: "edushasta.lol", name: "edushasta.lol", url: "wss://edushasta.lol/wisp/" },
    { id: "EU Central", name: "EU Central", url: "wss://eu-central.wisp.q13x.com/" },
    { id: "explorer.athom.lol", name: "explorer.athom.lol", url: "wss://explorer.athom.lol/wisp/" },
    { id: "FlareOS Wisp Relay (Cloudflare Workers)", name: "FlareOS Wisp Relay (Cloudflare Workers)", url: "wss://flareos-wisp-relay.openfiddles.workers.dev/wisp/" },
    { id: "flint7boq.irqsistemas.net", name: "flint7boq.irqsistemas.net", url: "wss://flint7boq.irqsistemas.net/w/" },
    { id: "fulcrumtheatreinc.com", name: "fulcrumtheatreinc.com", url: "wss://fulcrumtheatreinc.com/wisp/" },
    { id: "garbsoftball.com", name: "garbsoftball.com", url: "wss://garbsoftball.com/wisp/" },
    { id: "gointospace.app", name: "gointospace.app", url: "wss://gointospace.app/wisp/" },
    { id: "grades.aaravjuneja.com", name: "grades.aaravjuneja.com", url: "wss://grades.aaravjuneja.com/wisp/" },
    { id: "holywisp.fracit.al", name: "holywisp.fracit.al", url: "wss://holywisp.fracit.al/" },
    { id: "homeworkhelp.cc", name: "homeworkhelp.cc", url: "wss://homeworkhelp.cc/wisp/" },
    { id: "hurt-agata-liventcord-api-7072e9a6.koyeb.app", name: "hurt-agata-liventcord-api-7072e9a6.koyeb.app", url: "wss://hurt-agata-liventcord-api-7072e9a6.koyeb.app/" },
    { id: "info.hotelsunrisegrand.com", name: "info.hotelsunrisegrand.com", url: "wss://info.hotelsunrisegrand.com/wisp/" },
    { id: "info.shop1stoponline.com", name: "info.shop1stoponline.com", url: "wss://info.shop1stoponline.com/wisp/" },
    { id: "info.videnom.com", name: "info.videnom.com", url: "wss://info.videnom.com/wisp/" },
    { id: "inkmath.adijaya.id", name: "inkmath.adijaya.id", url: "wss://inkmath.adijaya.id/wisp/" },
    { id: "linuxontab-net.fly.dev", name: "linuxontab-net.fly.dev", url: "wss://linuxontab-net.fly.dev/wisp/" },
    { id: "petezahgames.com", name: "petezahgames.com", url: "wss://petezahgames.com/wisp/" },
    { id: "pgis-wisp.getvoroa.com", name: "pgis-wisp.getvoroa.com", url: "wss://pgis-wisp.getvoroa.com/" },
    { id: "pgis-wisp.joytree.site", name: "pgis-wisp.joytree.site", url: "wss://pgis-wisp.joytree.site/" },
    { id: "scramjet-app-akilesh-him.wasmer.app", name: "scramjet-app-akilesh-him.wasmer.app", url: "wss://scramjet-app-akilesh-him.wasmer.app/wisp/" },
    { id: "SE Asia", name: "SE Asia", url: "wss://se-asia.wisp.q13x.com/" },
    { id: "shadow-3.swanndvr.net", name: "shadow-3.swanndvr.net", url: "wss://shadow-3.swanndvr.net/wisp/" },
    { id: "shadow.curesoutpost.com", name: "shadow.curesoutpost.com", url: "wss://shadow.curesoutpost.com/wisp/" },
    { id: "Shasta (Cloudflare Pages)", name: "Shasta (Cloudflare Pages)", url: "wss://shasta-dtg.pages.dev/wisp/" },
    { id: "studyhub.asirargentina.com.ar", name: "studyhub.asirargentina.com.ar", url: "wss://studyhub.asirargentina.com.ar/wisp/" },
    { id: "studyhub.colegioitalocomposto.cl", name: "studyhub.colegioitalocomposto.cl", url: "wss://studyhub.colegioitalocomposto.cl/wisp/" },
    { id: "studyhub.kkmsilvia.com", name: "studyhub.kkmsilvia.com", url: "wss://studyhub.kkmsilvia.com/wisp/" },
    { id: "studyworkandmore.uk", name: "studyworkandmore.uk", url: "wss://studyworkandmore.uk/wisp/" },
    { id: "Superuser Wisp (Wasmer)", name: "Superuser Wisp (Wasmer)", url: "wss://superuser-wisp.wasmer.app/" },
    { id: "terbiumon.top", name: "terbiumon.top", url: "wss://terbiumon.top/wisp/" },
    { id: "tinf0il.site", name: "tinf0il.site", url: "wss://tinf0il.site/wisp/" },
    { id: "tokyo.new-updates.info", name: "tokyo.new-updates.info", url: "wss://tokyo.new-updates.info/wisp/" },
    { id: "truffled.lol", name: "truffled.lol", url: "wss://truffled.lol/wisp/" },
    { id: "US East", name: "US East", url: "wss://us-east.wisp.q13x.com/" },
    { id: "Vela Wisp (Render)", name: "Vela Wisp (Render)", url: "wss://vela-wisp.onrender.com/" },
    { id: "Wisp (Wasmer)", name: "Wisp (Wasmer)", url: "wss://wisp-85822.wasmer.app/" },
    { id: "Wisp Relay (Railway)", name: "Wisp Relay (Railway)", url: "wss://wisp-relay-production-193a5569.up.railway.app/" },
    { id: "Wisp Server Python (Render)", name: "Wisp Server Python (Render)", url: "wss://wisp-server-python-1-nljh.onrender.com/" },
    { id: "Wisp Server (Cloudflare Workers)", name: "Wisp Server (Cloudflare Workers)", url: "wss://wisp-server-workers.r58-factories.workers.dev/" },
    { id: "Wisp Server (Wasmer)", name: "Wisp Server (Wasmer)", url: "wss://wisp-server.wasmer.app/" },
    { id: "wisp.5-5d0.workers.dev", name: "wisp.5-5d0.workers.dev", url: "wss://wisp.5-5d0.workers.dev/" },
    { id: "wisp.adonis.best", name: "wisp.adonis.best", url: "wss://wisp.adonis.best/wisp/" },
    { id: "wisp.amdl.dev", name: "wisp.amdl.dev", url: "wss://wisp.amdl.dev/wisp/" },
    { id: "wisp.anjomous.workers.dev", name: "wisp.anjomous.workers.dev", url: "wss://wisp.anjomous.workers.dev/" },
    { id: "wisp.baby", name: "wisp.baby", url: "wss://wisp.baby/" },
    { id: "wisp.chedar.dev", name: "wisp.chedar.dev", url: "wss://wisp.chedar.dev/" },
    { id: "wisp.metallic.eu.org", name: "wisp.metallic.eu.org", url: "wss://wisp.metallic.eu.org/" },
    { id: "zayds.wispbyte.app", name: "zayds.wispbyte.app", url: "wss://zayds.wispbyte.app/" },
    { id: "lunar.asirargentina.com.ar", name: "lunar.asirargentina.com.ar", url: "wss://lunar.asirargentina.com.ar/w/" },
    { id: "lunar.colegioitalocomposto.cl", name: "lunar.colegioitalocomposto.cl", url: "wss://lunar.colegioitalocomposto.cl/w/" },
    { id: "lunar.kkmsilvia.com", name: "lunar.kkmsilvia.com", url: "wss://lunar.kkmsilvia.com/w/" },
    { id: "sciencenews.cc", name: "sciencenews.cc", url: "wss://sciencenews.cc/wisp/" },
    { id: "sciencepark.cc", name: "sciencepark.cc", url: "wss://sciencepark.cc/wisp/" },
    { id: "www.unitreview.website", name: "www.unitreview.website", url: "wss://www.unitreview.website/a/~w/" },

    // Did not answer from the test host on 2026-12-14. Kept as last-resort candidates.
    { id: "Anura 1", name: "Anura 1", url: "wss://anura.pro/" },
    { id: "Phantom", name: "Phantom", url: "wss://phantom.lol/wisp/" },
    { id: "rhw", name: "RHW", url: "wss://wisp.rhw.one/" },
    { id: "rhw-wisp", name: "RHW (/wisp/)", url: "wss://wisp.rhw.one/wisp/" },
    { id: "Alu 1", name: "Alu 1", url: "wss://aluu.xyz/wisp/" },
    { id: "Alu 2", name: "Alu 2", url: "wss://freemathhw.xyz/wisp/" },
    { id: "Alu 3", name: "Alu 3", url: "wss://canvaslogin.org/wisp/" },
    { id: "Alu 4", name: "Alu 4", url: "wss://tnlnda.xyz/wisp/" },
    { id: "Incognito 1", name: "Incognito 1", url: "wss://incog.works/wisp/" },
    { id: "Incognito 2", name: "Incognito 2", url: "wss://math.mathpuns.lol/wisp/" },
    { id: "Incognito 3", name: "Incognito 3", url: "wss://math.americahistory.online/wisp/" },
    { id: "Incognito 4", name: "Incognito 4", url: "wss://english.geniuslecture.club/wisp/" },
    { id: "Definitely Science 2", name: "Definitely Science 2", url: "wss://onlinegames.ro/wisp/" },
    { id: "Anura 2", name: "Anura 2", url: "wss://adoptmy.baby/" },
    { id: "Anura 3", name: "Anura 3", url: "wss://wallstjournal.click/" },
    { id: "Anura 4", name: "Anura 4", url: "wss://mexicoon.top/" },
    { id: "Anura 5", name: "Anura 5", url: "wss://onlineosdev.nl/" },
    { id: "Anura 6", name: "Anura 6", url: "wss://swordartii.online/" },
    { id: "Terbium 2", name: "Terbium 2", url: "wss://quantumchemistry.club/wisp/" },
    { id: "Terbium 3", name: "Terbium 3", url: "wss://explorechemistry.online/wisp/" },
    { id: "Terbium 4", name: "Terbium 4", url: "wss://webmath.help/wisp/" },
    { id: "play.wispnetwork.org", name: "play.wispnetwork.org", url: "wss://play.wispnetwork.org/" },
    { id: "proxy.crllect.dev", name: "proxy.crllect.dev", url: "wss://proxy.crllect.dev/wisp/" },
    { id: "backend.crllect.dev", name: "backend.crllect.dev", url: "wss://backend.crllect.dev/wisp/" },
    { id: "pycoder42--5d21a10c4c0811f1a553ee650bb23af1.web.val.run", name: "pycoder42--5d21a10c4c0811f1a553ee650bb23af1.web.val.run", url: "wss://pycoder42--5d21a10c4c0811f1a553ee650bb23af1.web.val.run/" },
    { id: "Radius 1", name: "Radius 1", url: "wss://radiusproxy.app/wisp/" },
    { id: "Radius 1 (Adblock)", name: "Radius 1 (Adblock)", url: "wss://radiusproxy.app/adblock/" },
    { id: "Radius 2", name: "Radius 2", url: "wss://radiusowski.site/wisp/" },
    { id: "Radius 2 (Adblock)", name: "Radius 2 (Adblock)", url: "wss://radiusowski.site/adblock/" },
  ];

  const KEYS = {
    /**
     * Last endpoint a request was actually sent through. This may be an
     * automatic fallback, which is why it is *not* the user's preference.
     */
    active: "graip_wispUrl",
    /**
     * The endpoint the user chose (a preset id, "Custom", or absent for the
     * default). Automatic failover must never overwrite this: a server that was
     * down for one minute should not permanently replace the choice someone
     * made deliberately.
     */
    preset: "graip_wispUrlSelected",
    /** Last endpoint typed in by hand, kept so it can be retried later. */
    custom: "graip_wispUrlCustom",
    /** Timestamp of the last successful handshake. */
    verifiedAt: "graip_wispUrlVerifiedAt",
    /**
     * Endpoint picked automatically because the preferred one did not answer.
     * Cleared as soon as the preferred endpoint works again.
     */
    fallback: "graip_wispUrlFallback",
  };

  /**
   * The endpoint used when the user has never chosen one: the first entry in
   * PRESETS, which is the default public server.
   */
  const DEFAULT_URL = PRESETS[0].url;

  /**
   * R8-05: the "Auto" entry. It is not a server, so it is not in PRESETS and never reaches
   * libcurl. The selection stores this id; the page resolves it to the fastest reachable server.
   */
  const AUTO_ID = "Auto";
  const AUTO_NAME = "Auto (fastest server)";

  /**
   * A Wisp server can be hosted by this deployment itself. It is worth offering
   * in the picker (a self-hosted endpoint is the fastest and most reliable
   * option) but it is not added to the automatic probe pool, because most
   * static deployments do not run one and probing it would waste a handshake
   * timeout on every navigation.
   *
   * @returns {{id: string, name: string, url: string}|null}
   */
  function localPreset() {
    const loc = global.location;
    if (!loc || !loc.host || !loc.protocol) return null;
    if (loc.protocol !== "https:" && loc.protocol !== "http:") return null;

    const scheme = loc.protocol === "https:" ? "wss:" : "ws:";
    return {
      id: "Local",
      name: `This site (${loc.host})`,
      url: `${scheme}//${loc.host}/wisp/`,
    };
  }

  function storage() {
    try {
      return global.localStorage;
    } catch (error) {
      return null;
    }
  }

  function read(key) {
    const store = storage();
    if (!store) return null;
    try {
      return store.getItem(key);
    } catch (error) {
      return null;
    }
  }

  function write(key, value) {
    const store = storage();
    if (!store) return;
    try {
      store.setItem(key, value);
    } catch (error) {
      /* private mode / quota — the in-memory cache still covers this session */
    }
  }

  /**
   * Turn whatever the user (or an older version of graip) stored into a URL that
   * libcurl will accept: ws:// or wss:// scheme, trailing slash, nothing else.
   *
   * Anything that parses as a URL is returned, including a bare word (treated as
   * a hostname, so "ws://localhost:8080" keeps working) — being wrong here only
   * costs a failed probe, while rejecting a valid endpoint breaks the proxy.
   *
   * @param {string} raw
   * @returns {string|null} normalized URL, or null when it cannot be parsed
   */
  function normalizeWispUrl(raw) {
    if (typeof raw !== "string") return null;

    let value = raw.trim();
    if (!value) return null;

    if (value.startsWith("//")) {
      value = "wss:" + value;
    } else if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
      value = "wss://" + value;
    }

    value = value.replace(/^http:/i, "ws:").replace(/^https:/i, "wss:");

    let parsed;
    try {
      parsed = new URL(value);
    } catch (error) {
      return null;
    }

    if (parsed.protocol !== "ws:" && parsed.protocol !== "wss:") return null;
    if (!parsed.hostname) return null;

    if (!parsed.pathname.endsWith("/")) parsed.pathname += "/";
    // wisp endpoints have no business carrying a fragment
    parsed.hash = "";

    return parsed.toString();
  }

  function presetForUrl(url) {
    return PRESETS.find((preset) => preset.url === url) || null;
  }

  // Saved selections from earlier builds carry the old id strings. Each one maps to
  // the preset that now has the same endpoint, so the choice survives the rename.
  const LEGACY_IDS = {
    "Wisp Network": "play.wispnetwork.org",
    "Crllect Proxy": "proxy.crllect.dev",
    "Crllect Backend": "backend.crllect.dev",
    "Val Town": "pycoder42--5d21a10c4c0811f1a553ee650bb23af1.web.val.run",
  };

  function presetForId(id) {
    const key = Object.prototype.hasOwnProperty.call(LEGACY_IDS, id) ? LEGACY_IDS[id] : id;
    return PRESETS.find((preset) => preset.id === key) || null;
  }

  /**
   * Resolve the endpoint the user asked for, without trusting that it is usable.
   * The user's saved choice wins: a dropdown preset, a hand typed custom URL, or
   * this deployment's own /wisp/ endpoint. Only when nothing was ever chosen does
   * the remembered active URL (possibly a fallback) or the default apply.
   *
   * @returns {string} a normalized URL, always safe to hand to libcurl
   */
  function getConfiguredUrl() {
    const selection = read(KEYS.preset);

    // Auto: use the fastest server found on this page load (or the last one found), else the default.
    if (selection === AUTO_ID) {
      const found = normalizeWispUrl(read(KEYS.active));
      return found || DEFAULT_URL;
    }

    // An explicit pick always wins. Automatic failover writes KEYS.active and
    // KEYS.fallback only, so the next page load retries the endpoint the user
    // actually chose instead of silently staying on a fallback forever.
    if (selection === "Custom") {
      const custom = normalizeWispUrl(read(KEYS.custom));
      if (custom) return custom;
    }

    // "Fallback" is what older builds wrote over the selection; treat it as
    // "no explicit choice" so it heals instead of sticking.
    const preset = presetForId(selection);
    if (preset) return preset.url;

    const local = localPreset();
    if (local && selection === local.id) return local.url;

    const custom = normalizeWispUrl(read(KEYS.custom));
    if (custom) return custom;

    // Nothing was ever chosen (fresh install, or only an old active URL).
    const active = normalizeWispUrl(read(KEYS.active));
    if (active) return active;

    return DEFAULT_URL;
  }

  /**
   * The endpoint that was last used successfully, which is not necessarily the
   * one the user chose: it can be an automatic fallback.
   *
   * @returns {string} a normalized URL
   */
  function getActiveUrl() {
    const active = normalizeWispUrl(read(KEYS.active));
    return active || getConfiguredUrl();
  }

  /**
   * The automatic fallback currently in use, or null when the configured
   * endpoint is the one being used.
   *
   * @returns {string|null}
   */
  function getFallbackUrl() {
    const fallback = normalizeWispUrl(read(KEYS.fallback));
    if (!fallback) return null;
    return fallback === normalizeWispUrl(getConfiguredUrl()) ? null : fallback;
  }

  /** @returns {boolean} whether traffic is going through an automatic fallback */
  function isUsingFallback() {
    return Boolean(getFallbackUrl());
  }

  /**
   * Ordered, de-duplicated list of endpoints to try.
   *
   * `exclude` is used after a destination request fails. A Wisp handshake can
   * succeed while one exit server is unable to complete a particular site's TLS
   * handshake, so retrying the same endpoint would just repeat the same error.
   *
   * @param {{ exclude?: string[] }} [options]
   */
  function candidateList(options) {
    const excluded = new Set(
      (options && Array.isArray(options.exclude) ? options.exclude : [])
        .map(normalizeWispUrl)
        .filter(Boolean)
    );
    const seen = new Set();
    const list = [];

    const add = (value) => {
      const url = normalizeWispUrl(value);
      if (url && !excluded.has(url) && !seen.has(url)) {
        seen.add(url);
        list.push(url);
      }
    };

    add(getConfiguredUrl());
    add(read(KEYS.custom));
    PRESETS.forEach((preset) => add(preset.url));

    return list;
  }

  /**
   * The browser client opens the socket without a subprotocol, so Wisp servers
   * must use the v1 handshake: CONTINUE (0x03), stream 0, and a uint32 buffer
   * count. Treating any WebSocket message as success lets unrelated JSON sockets
   * masquerade as Wisp routes.
   */
  function isWispV1ContinueFrame(data) {
    let bytes;
    try {
      if (!data || typeof data !== "object" || typeof data.byteLength !== "number") return false;
      bytes = data.buffer
        ? new Uint8Array(data.buffer, data.byteOffset || 0, data.byteLength)
        : new Uint8Array(data);
    } catch (error) {
      return false;
    }

    return (
      bytes.byteLength >= 9 &&
      bytes[0] === 0x03 &&
      bytes[1] === 0 &&
      bytes[2] === 0 &&
      bytes[3] === 0 &&
      bytes[4] === 0
    );
  }

  /**
   * Check that a server really speaks Wisp v1. A WebSocket open is not enough;
   * the initial CONTINUE frame must be valid or curl error 7 will follow later.
   *
   * Always resolves; never throws, so it is safe to race a whole pool of servers.
   *
   * @param {string} url
   * @param {{ timeoutMs?: number }} [options]
   * @returns {Promise<{ok:boolean,url:string,ms:number,reason?:string,detail?:string}>}
   */
  function probeWispServer(url, options) {
    const timeoutMs = (options && options.timeoutMs) || 4000;
    const started = Date.now();

    return new Promise((resolve) => {
      let socket;
      try {
        socket = new WebSocket(url);
      } catch (error) {
        resolve({
          ok: false,
          url,
          ms: 0,
          reason: "invalid-url",
          detail: (error && error.message) || String(error),
        });
        return;
      }

      let settled = false;

      const finish = (result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          socket.onopen = null;
          socket.onmessage = null;
          socket.onerror = null;
          socket.onclose = null;
        } catch (error) {
          /* ignore */
        }
        try {
          if (socket.readyState === 0 || socket.readyState === 1) socket.close();
        } catch (error) {
          /* ignore */
        }
        const outcome = Object.assign({ url, ms: Date.now() - started }, result);
        if (outcome.ok) {
          logEvent("debug", "wisp handshake ok", { url, ms: outcome.ms });
        } else {
          logEvent("warn", "wisp probe failed", {
            url,
            reason: outcome.reason,
            detail: outcome.detail,
            ms: outcome.ms,
          });
        }
        resolve(outcome);
      };

      const timer = setTimeout(() => {
        // CONNECTING -> we never even got a socket; OPEN -> it is not a wisp server
        finish({
          ok: false,
          reason: socket.readyState === 0 ? "timeout-connect" : "timeout-response",
        });
      }, timeoutMs);

      try {
        socket.binaryType = "arraybuffer";
      } catch (error) {
        /* Blob frames cannot be checked synchronously; modern browsers use ArrayBuffer. */
      }

      socket.onmessage = (event) => {
        if (!isWispV1ContinueFrame(event && event.data)) {
          finish({ ok: false, reason: "invalid-handshake" });
          return;
        }
        finish({ ok: true });
      };
      socket.onerror = () => finish({ ok: false, reason: "socket-error" });
      socket.onclose = (event) =>
        finish({
          ok: false,
          reason: "closed",
          detail: event && event.code ? String(event.code) : "",
        });
    });
  }

  /**
   * Probe a list of servers concurrently and hand back the first one that answers.
   *
   * @param {string[]} urls
   * @param {{ concurrency?: number, timeoutMs?: number, maxWaitMs?: number, onStatus?: Function }} [options]
   * @returns {Promise<{ok:boolean,url:string,ms:number}|null>}
   */
  function probePool(urls, options) {
    const opts = options || {};
    const concurrency = Math.max(1, Math.min(opts.concurrency || 4, urls.length || 1));
    let cursor = 0;
    let found = false;

    const worker = async () => {
      while (!found && cursor < urls.length) {
        const url = urls[cursor++];
        if (opts.onStatus) opts.onStatus({ phase: "testing", url });
        const result = await probeWispServer(url, { timeoutMs: opts.timeoutMs });
        if (result.ok) {
          found = true;
          return result;
        }
        if (opts.onStatus) opts.onStatus({ phase: "failed", result });
      }
      return null;
    };

    return new Promise((resolve) => {
      let settled = false;
      let remaining = concurrency;

      const finish = (value) => {
        if (settled) return;
        settled = true;
        found = true; // stop the other workers picking up new urls
        clearTimeout(giveUp);
        resolve(value);
      };

      // a pool where nothing answers should still report back quickly
      const giveUp = setTimeout(() => finish(null), opts.maxWaitMs || 20000);

      for (let i = 0; i < concurrency; i++) {
        worker().then(
          (result) => {
            if (result) {
              finish(result);
              return;
            }
            remaining--;
            if (remaining === 0) finish(null);
          },
          () => {
            remaining--;
            if (remaining === 0) finish(null);
          }
        );
      }
    });
  }

  /**
   * R8-05: probe every candidate with bounded concurrency and keep the fastest one that answers.
   * Unlike probePool (first answer wins), this waits for the whole list, or for the budget, and
   * then returns the lowest handshake time. Each probe keeps the per-probe timeout; the budget
   * (maxWaitMs) is the same deadline the pool uses. Nothing is saved here.
   *
   * @param {string[]} urls
   * @param {{ concurrency?: number, timeoutMs?: number, maxWaitMs?: number }} [options]
   * @returns {Promise<{ best: ({ok:boolean,url:string,ms:number}|null), probed: number, reachable: number }>}
   */
  function probeFastest(urls, options) {
    const opts = options || {};
    const list = (Array.isArray(urls) ? urls : []).slice();
    const concurrency = Math.max(1, Math.min(opts.concurrency || POOL_CONCURRENCY, list.length || 1));
    const deadline = Date.now() + (opts.maxWaitMs || POOL_BUDGET_MS);
    const results = [];
    let cursor = 0;

    const worker = async () => {
      while (cursor < list.length && Date.now() < deadline) {
        const url = list[cursor++];
        const result = await probeWispServer(url, { timeoutMs: opts.timeoutMs || 4000 });
        results.push(result);
      }
    };

    // The budget bounds the wait: a probe still running at the deadline is not counted.
    const budget = new Promise((resolve) => {
      const timer = setTimeout(() => resolve("budget"), Math.max(0, deadline - Date.now()));
      if (timer && typeof timer.unref === "function") timer.unref();
    });
    const pool = Promise.all(Array.from({ length: concurrency }, () => worker())).then(() => "done");

    return Promise.race([pool, budget]).then(() => {
      const ok = results.filter((r) => r && r.ok);
      ok.sort((a, b) => a.ms - b.ms);
      return { best: ok[0] || null, probed: results.length, reachable: ok.length };
    });
  }

  /** Per-tab cache so repeated navigations do not re-probe everything. */
  const state = { verified: null, inflight: null };

  /**
   * Report probe results to the debug log. Wisp trouble is the single most
   * common cause of "the proxy is broken", so every probe outcome is recorded.
   */
  function logEvent(level, message, data) {
    const logger = global.GraipLog;
    if (!logger || typeof logger[level] !== "function") return;
    logger[level]("wisp", message, data);
  }

  /**
   * Remember a server the user picked by hand (settings page).
   *
   * @param {string} url
   * @param {{ custom?: boolean }} [options]
   * @returns {string|null} the normalized URL, or null when it was unusable
   */
  function setActiveServer(url, options) {
    const normalized = normalizeWispUrl(url);
    if (!normalized) return null;

    write(KEYS.active, normalized);
    // picking a server by hand ends any fallback state
    write(KEYS.fallback, "");

    if (options && options.custom) {
      write(KEYS.custom, normalized);
      write(KEYS.preset, "Custom");
    }

    const preset = presetForUrl(normalized);
    const local = localPreset();
    if (options && options.custom) {
      // already handled above
    } else if (preset) {
      write(KEYS.preset, preset.id);
    } else if (local && local.url === normalized) {
      write(KEYS.preset, local.id);
    }

    // a hand picked server has not been proven yet
    state.verified = null;
    logEvent("info", "wisp server chosen in settings", { url: normalized, custom: !!(options && options.custom) });
    return normalized;
  }

  /**
   * Hand back an endpoint that has been proven reachable, failing over through the
   * pool when the configured one is dead.
   *
   * @param {{ force?: boolean, timeoutMs?: number, concurrency?: number, maxWaitMs?: number, exclude?: string[], onStatus?: Function }} [options]
   * @returns {Promise<{ok:boolean,url:string,ms:number}|null>}
   */
  function getWorkingWispServer(options) {
    const opts = options || {};
    const excluded = new Set(
      (Array.isArray(opts.exclude) ? opts.exclude : [])
        .map(normalizeWispUrl)
        .filter(Boolean)
    );

    if (
      state.verified &&
      !opts.force &&
      !excluded.has(normalizeWispUrl(state.verified.url))
    ) {
      return Promise.resolve(state.verified);
    }
    if (state.inflight && !opts.force && excluded.size === 0) {
      return state.inflight;
    }

    state.inflight = (async () => {
      // R8-05: Auto probes every server on each page load and uses the fastest one that answers.
      if (read(KEYS.preset) === AUTO_ID && excluded.size === 0) {
        const best = await findBestServer({
          source: "auto",
          concurrency: opts.concurrency,
          timeoutMs: opts.timeoutMs,
          maxWaitMs: opts.maxWaitMs,
        });
        if (best) {
          if (opts.onStatus) opts.onStatus({ phase: "selected", result: best });
          return best;
        }
        // Nothing answered: fall through to the normal path, which probes the default server.
      }

      const preferred = normalizeWispUrl(getConfiguredUrl());
      let result = null;

      // Respect the endpoint chosen in Settings first. Fall back quickly if it
      // does not answer, rather than racing every community route and silently
      // replacing the user's selection with whichever handshake wins first.
      if (preferred && !excluded.has(preferred)) {
        if (opts.onStatus) opts.onStatus({ phase: "testing", url: preferred });
        result = await probeWispServer(preferred, {
          timeoutMs: opts.preferredTimeoutMs || 1500,
        });
        if (!result.ok) {
          if (opts.onStatus) opts.onStatus({ phase: "failed", result });
          result = null;
        }
      }

      if (!result) {
        const candidates = candidateList({
          exclude: [...excluded, ...(preferred ? [preferred] : [])],
        });
        if (!candidates.length) return null;

        // CR-01: 8 workers x 4 s inside a 20 s budget start about 40 candidates (the answered tier first).
        result = await probePool(candidates, {
          concurrency: opts.concurrency || POOL_CONCURRENCY,
          timeoutMs: opts.timeoutMs || 4000,
          maxWaitMs: opts.maxWaitMs || POOL_BUDGET_MS,
          onStatus: opts.onStatus,
        });
      }

      if (result) {
        const previousActive = normalizeWispUrl(read(KEYS.active));
        write(KEYS.active, result.url);
        write(KEYS.verifiedAt, String(Date.now()));

        logEvent("info", "wisp server selected", {
          url: result.url,
          preferred,
          fallback: result.url !== preferred,
        });

        // Remember *why* traffic moved, without touching the saved preference.
        if (result.url === preferred) {
          write(KEYS.fallback, "");
        } else {
          write(KEYS.fallback, result.url);
        }

        state.verified = result;
        if (previousActive !== result.url && typeof global.dispatchEvent === "function") {
          try {
            global.dispatchEvent(
              new CustomEvent("graipWispServerChanged", { detail: result.url })
            );
          } catch (error) {
            /* non-browser test environments may not provide CustomEvent */
          }
        }
      } else {
        state.verified = null;
        logEvent("error", "no wisp server answered", {
          preferred,
          tried: candidateList({ exclude: [...excluded] }).length,
        });
      }

      return result;
    })();

    const inflight = state.inflight;
    inflight.then(() => {
      if (state.inflight === inflight) state.inflight = null;
    });

    return inflight;
  }

  /** Host only, for the debug log. No path, no query: the log never records a query URL. */
  function hostOf(url) {
    try { return new URL(url).host; } catch (_) { return ""; }
  }

  /**
   * R8-05: probe every server once, keep the fastest reachable one and save it.
   * Used by "Find best server" and by the Auto selection on each page load. Bounded concurrency and
   * the existing deadline rules apply. Returns null when nothing answered (the saved choice is kept).
   *
   * @param {{ concurrency?: number, timeoutMs?: number, maxWaitMs?: number, source?: string }} [options]
   * @returns {Promise<{ok:boolean,url:string,ms:number}|null>}
   */
  function persistChoice(url) {
    const preset = presetForUrl(url);
    const local = localPreset();
    if (preset) write(KEYS.preset, preset.id);
    else if (local && local.url === url) write(KEYS.preset, local.id);
    else { write(KEYS.custom, url); write(KEYS.preset, "Custom"); }
  }

  async function findBestServer(options) {
    const opts = options || {};
    const candidates = candidateList({});
    const started = Date.now();
    const outcome = await probeFastest(candidates, {
      concurrency: opts.concurrency || POOL_CONCURRENCY,
      timeoutMs: opts.timeoutMs || 4000,
      maxWaitMs: opts.maxWaitMs || POOL_BUDGET_MS,
    });
    const best = outcome.best;
    if (!best) {
      logEvent("warn", "best server search found no server", {
        source: opts.source || "unknown", probed: outcome.probed, ms: Date.now() - started,
      });
      return null;
    }
    write(KEYS.active, best.url);
    write(KEYS.verifiedAt, String(Date.now()));
    write(KEYS.fallback, "");
    // R10-21: a server the user picked with the button is their choice, as if picked in Settings.
    if (opts.source === "button") persistChoice(best.url);
    state.verified = best;
    logEvent("info", "best server chosen", {
      source: opts.source || "unknown",
      host: hostOf(best.url),
      ms: best.ms,
      probed: outcome.probed,
      reachable: outcome.reachable,
    });
    return best;
  }

  /** Forget the cached server so the next call probes from scratch. */
  function resetCache() {
    state.verified = null;
    state.inflight = null;
  }

  /**
   * Point the transport at a wisp server that answers.
   *
   * @param {{ setTransport: (url: string) => Promise<void> }} target whatever owns the transport
   * @param {{ force?: boolean, timeoutMs?: number, concurrency?: number, maxWaitMs?: number, exclude?: string[], onStatus?: Function }} [options]
   * @returns {Promise<string>} the endpoint now in use
   */
  async function configureTransport(target, options) {
    const opts = options || {};
    if (!target || typeof target.setTransport !== "function") {
      throw new Error("No transport target was given to configureTransport().");
    }

    const server = await getWorkingWispServer(opts);
    if (!server) {
      const error = new Error(
        "No wisp server could be reached. Every proxy request will fail until a " +
          "working server is set in Settings -> Proxy."
      );
      error.code = "NO_WISP_SERVER";
      error.attempted = candidateList(opts);
      throw error;
    }

    await target.setTransport(server.url);
    return server.url;
  }

  /** libcurl error number from one of its rejection messages, when present. */
  function curlCode(error) {
    const message = (error && (error.message || String(error))) || "";
    const match = message.match(/error code (-?\d+)/);
    return match ? Number(match[1]) : null;
  }

  /**
   * Turn a transport failure into something a person can act on.
   *
   * @param {unknown} error
   * @returns {string}
   */
  function describeError(error) {
    const message = (error && (error.message || String(error))) || "Unknown proxy error";

    if (/no bare clients|no BareTransport was set/i.test(message)) {
      return "The proxy transport never started. Reload the page to try again.";
    }

    if (error && error.code === "NO_WISP_SERVER") {
      return (
        "None of the proxy servers on the list could be reached. Open Settings -> " +
        "Proxy and set a wisp server that works on your network."
      );
    }

    if (global.GraipProxyErrors) {
      const classification = global.GraipProxyErrors.classify(error);
      if (classification.kind === "connectivity") {
        return (
          "graip could not reach its proxy server (" +
          getConfiguredUrl() +
          "). The server is either down or blocked on this network. graip will keep " +
          "trying the other servers on the list."
        );
      }
      if (classification.kind !== "other") {
        return global.GraipProxyErrors.userMessage(classification);
      }
    }

    if (/wasm not loaded|load_wasm|failed to load wasm/i.test(message)) {
      return "The proxy's libcurl WebAssembly runtime did not load. Reload the page and try again.";
    }

    if (curlCode(error) === 7 || /could not connect to server/i.test(message)) {
      return (
        "graip could not reach its proxy server (" +
        getConfiguredUrl() +
        "). The server is either down or blocked on this network. graip will keep " +
        "trying the other servers on the list."
      );
    }

    return message;
  }

  global.GraipWisp = {
    PRESETS,
    KEYS,
    DEFAULT_URL,
    normalizeWispUrl,
    getConfiguredUrl,
    getActiveUrl,
    getFallbackUrl,
    isUsingFallback,
    localPreset,
    candidateList,
    presetForUrl,
    presetForId,
    probeWispServer,
    probePool,
    setActiveServer,
    probeFastest,
    findBestServer,
    AUTO_ID,
    AUTO_NAME,
    hostOf,
    getWorkingWispServer,
    configureTransport,
    resetCache,
    curlCode,
    describeError,
  };
})(typeof window !== "undefined" ? window : globalThis);
