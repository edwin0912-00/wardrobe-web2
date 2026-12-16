/* WARDROBE — Dual-Tier 4D WebGL Rack Shell Controller (MVP Hardened)
 * Lazy-loads Tier-0 (Raw WebGL2 2.5D PBR Relighting) on demand with 0 bytes at
 * initial page load, enforces per-navigation tokens + strict origin/source/open
 * guards, awaits wearFromRack with structured failure feedback, manages sibling
 * inert containment + parent escape hatch + handshake timeout, and tears down
 * WebGL completely on close.
 */
(function (global) {
  'use strict';

  var RACK_VERSION = '20261212-mvp3';
  var HANDSHAKE_TIMEOUT_MS = 3500;
  var TIER_URLS = {
    tier0: 'rack/tier0.html?v=' + RACK_VERSION,
    tier1: 'rack/tier1.html?v=' + RACK_VERSION
  };
  var FALLBACK_INERT_SELECTORS = [
    '.skip',
    '[data-track]',
    '.brand',
    '.nav',
    '.mark',
    '.chrome-actions',
    '.legs',
    '.hud',
    '.gate',
    '.scroll-cue'
  ];

  function isReducedMotion() {
    try {
      return !!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (ignore) {
      return false;
    }
  }

  function readRackSyncState() {
    try {
      if (global.ui && typeof global.ui.getRackSyncState === 'function') {
        var st = global.ui.getRackSyncState();
        if (st && typeof st === 'object') {
          return {
            hasUserModel: !!st.hasUserModel,
            userItems: Array.isArray(st.items) ? st.items : []
          };
        }
      }
    } catch (ignore) {}
    return { hasUserModel: false, userItems: [] };
  }

  function initRackShell() {
    var layer = document.querySelector('[data-rack-layer]');
    var frame = document.querySelector('[data-rack-frame]');
    if (!layer || !frame) return;

    var fallbackEl = layer.querySelector ? layer.querySelector('[data-rack-fallback]') : null;
    var isOpen = false;
    var activeTier = 'tier0';
    var activeCapsule = 'signature';
    var selectedId = null;
    var muted = false;
    var materialOverrides = Object.create(null);

    function syncInitialMuteFromHost() {
      try {
        if (global.wardrobeAudio && typeof global.wardrobeAudio.state === 'function') {
          var st = global.wardrobeAudio.state();
          if (st && typeof st.muted === 'boolean') {
            muted = st.muted;
          }
        }
      } catch (ignore) {}
    }
    syncInitialMuteFromHost();
    var lastTriggerEl = null;
    var navSeq = 0;
    var activeNavToken = '';
    var wearInFlight = false;
    var wearOpSeq = 0;
    var activeWearOpId = 0;
    var activeWearGarmentId = null;
    var activeWearAbort = null;
    var activePrepAbort = null;
    var handshakeReady = false;
    var handshakeTimer = null;

    function abortActiveWear(notifyChild) {
      var hadWear = wearInFlight || !!activeWearAbort;
      if (activeWearAbort) {
        try { activeWearAbort.abort(); } catch (ignore) {}
        activeWearAbort = null;
      }
      activeWearOpId = 0;
      activeWearGarmentId = null;
      wearInFlight = false;
      if (notifyChild && hadWear && isOpen && handshakeReady) {
        postToFrame({
          type: 'wardrobe:rack:wear-result',
          token: activeNavToken,
          ok: false,
          code: 'cancelled',
          message: ''
        });
      }
    }

    function abortAllAsync() {
      abortActiveWear(false);
      if (activePrepAbort) {
        try { activePrepAbort.abort(); } catch (ignore) {}
        activePrepAbort = null;
      }
    }
    var inertRecords = [];

    if (!frame.hasAttribute('tabindex')) {
      frame.setAttribute('tabindex', '-1');
    }

    function nextNavToken() {
      navSeq += 1;
      return 'nav_' + navSeq + '_' + Math.random().toString(36).slice(2, 8);
    }

    function clearHandshakeTimer() {
      if (handshakeTimer !== null) {
        clearTimeout(handshakeTimer);
        handshakeTimer = null;
      }
    }

    function setFallbackVisible(visible) {
      if (!fallbackEl) return;
      fallbackEl.hidden = !visible;
      fallbackEl.setAttribute('aria-hidden', visible ? 'false' : 'true');
    }

    function setSiblingsInert(enable) {
      if (enable) {
        if (inertRecords.length) return;
        var seen = [];
        function markInert(el) {
          if (!el || el === layer || seen.indexOf(el) >= 0) return;
          if (typeof el.contains === 'function' && el.contains(layer)) return;
          seen.push(el);
          inertRecords.push({
            el: el,
            prevInert: Boolean(el.inert),
            hadAttr: typeof el.hasAttribute === 'function' ? el.hasAttribute('inert') : false
          });
          el.inert = true;
          if (typeof el.setAttribute === 'function') el.setAttribute('inert', '');
        }
        // Walk ancestor chain up to document.body and isolate every non-ancestor sibling
        var cur = layer;
        var walked = false;
        while (cur && cur.parentElement && cur !== document.body) {
          var parent = cur.parentElement;
          var kids = parent.children || [];
          for (var k = 0; k < kids.length; k++) {
            if (kids[k] !== cur) markInert(kids[k]);
          }
          walked = true;
          cur = parent;
        }
        if (!walked) {
          FALLBACK_INERT_SELECTORS.forEach(function (selector) {
            var nodes = document.querySelectorAll ? document.querySelectorAll(selector) : [];
            for (var i = 0; i < nodes.length; i++) markInert(nodes[i]);
          });
        }
        return;
      }
      for (var j = 0; j < inertRecords.length; j++) {
        var rec = inertRecords[j];
        rec.el.inert = rec.prevInert;
        if (!rec.prevInert && !rec.hadAttr && typeof rec.el.removeAttribute === 'function') {
          rec.el.removeAttribute('inert');
        }
      }
      inertRecords = [];
    }

    function focusFrame() {
      if (!isOpen) return;
      try {
        if (typeof frame.focus === 'function') frame.focus();
      } catch (ignore) {}
    }

    function postToFrame(payload) {
      if (!isOpen) return false;
      var win = frame.contentWindow;
      if (!win || typeof win.postMessage !== 'function') return false;
      try {
        win.postMessage(payload, global.location.origin);
        return true;
      } catch (ignore) {
        return false;
      }
    }

    function postInitToFrame(syncOverride) {
      var sync = syncOverride || readRackSyncState();
      var payload = {
        type: 'wardrobe:rack:init',
        token: activeNavToken,
        selectedId: selectedId,
        muted: muted,
        reducedMotion: isReducedMotion(),
        hasUserModel: sync.hasUserModel,
        userItems: sync.userItems,
        materialOverrides: Object.assign({}, materialOverrides)
      };
      if (activeCapsule && activeCapsule !== 'signature') {
        payload.capsule = activeCapsule;
      }
      postToFrame(payload);
    }

    function hydrateSavedProfileRackAsync(expectedToken) {
      if (!global.ui || typeof global.ui.prepareRackSyncState !== 'function') return;
      var beforeSig = JSON.stringify(readRackSyncState().userItems.map(function (it) { return it && it.id; }));
      if (activePrepAbort) {
        try { activePrepAbort.abort(); } catch (ignore) {}
      }
      activePrepAbort = typeof AbortController === 'function' ? new AbortController() : null;
      var prepAbort = activePrepAbort;
      Promise.resolve(global.ui.prepareRackSyncState({
        signal: prepAbort ? prepAbort.signal : undefined
      })).then(function (nextSync) {
        if (activePrepAbort === prepAbort) activePrepAbort = null;
        if (!isOpen || activeNavToken !== expectedToken) return;
        var itemsList = nextSync && Array.isArray(nextSync.items) ? nextSync.items : [];
        var afterSig = JSON.stringify(itemsList.map(function (it) { return it && it.id; }));
        if (afterSig !== beforeSig) {
          postInitToFrame({
            hasUserModel: !!(nextSync && nextSync.hasUserModel),
            userItems: itemsList
          });
        }
      }, function () {
        if (activePrepAbort === prepAbort) activePrepAbort = null;
      });
    }

    function rememberStateFromMessage(msg) {
      if (!msg || typeof msg !== 'object') return;
      if (typeof msg.selectedId === 'string' && msg.selectedId.trim()) {
        selectedId = msg.selectedId.trim();
      } else if (msg.selectedId === null) {
        selectedId = null;
      }
      if (typeof msg.muted === 'boolean') {
        muted = msg.muted;
      }
      if (typeof msg.capsule === 'string') {
        var cap = msg.capsule.trim().toLowerCase();
        if (cap === 'signature' || cap === 'archive') {
          activeCapsule = cap;
        }
      }
      if (typeof msg.material === 'string' && msg.material.trim() && selectedId) {
        var matKey = msg.material.trim().toLowerCase();
        if (matKey === 'wool' || matKey === 'silk' || matKey === 'cotton' || matKey === 'leather' || matKey === 'cashmere') {
          materialOverrides[selectedId] = matKey;
        }
      }
    }

    function armHandshakeTimeout(expectedToken) {
      clearHandshakeTimer();
      setFallbackVisible(false);
      handshakeTimer = setTimeout(function () {
        handshakeTimer = null;
        if (!isOpen || handshakeReady || activeNavToken !== expectedToken) return;
        setFallbackVisible(true);
      }, HANDSHAKE_TIMEOUT_MS);
    }

    function loadTier(tier) {
      var targetTier = tier === 'tier1' ? 'tier1' : 'tier0';
      abortAllAsync();
      activeTier = targetTier;
      activeNavToken = nextNavToken();
      handshakeReady = false;
      layer.removeAttribute('data-rack-ready');
      armHandshakeTimeout(activeNavToken);
      frame.src = TIER_URLS[targetTier] + '&token=' + encodeURIComponent(activeNavToken);
      frame.setAttribute('data-loaded-tier', targetTier);
    }

    function open(tier) {
      var targetTier = tier === 'tier1' ? 'tier1' : 'tier0';
      var wasOpen = isOpen;
      if (!wasOpen && document.activeElement && document.activeElement !== document.body) {
        lastTriggerEl = document.activeElement;
      }
      if (!wasOpen) {
        syncInitialMuteFromHost();
        try {
          if (global.wardrobeAudio && global.wardrobeAudio.sfx && typeof global.wardrobeAudio.sfx.playArrival === 'function') {
            global.wardrobeAudio.sfx.playArrival(0);
          }
        } catch (ignore) {}
      }
      isOpen = true;
      layer.hidden = false;
      layer.setAttribute('aria-hidden', 'false');
      layer.setAttribute('data-open', '1');
      document.documentElement.setAttribute('data-rack-open', '1');
      setSiblingsInert(true);

      var needsLoad =
        frame.getAttribute('data-loaded-tier') !== targetTier ||
        !frame.getAttribute('src') ||
        !activeNavToken;
      if (needsLoad) {
        loadTier(targetTier);
      } else {
        focusFrame();
        postInitToFrame();
      }

      document.querySelectorAll('button[data-rack-open]').forEach(function (btn) {
        btn.setAttribute('aria-pressed', 'true');
      });
    }

    function close() {
      if (!isOpen) return;
      isOpen = false;
      clearHandshakeTimer();
      abortAllAsync();
      activeNavToken = '';
      handshakeReady = false;
      setFallbackVisible(false);
      layer.removeAttribute('data-rack-ready');
      layer.removeAttribute('data-open');
      layer.hidden = true;
      layer.setAttribute('aria-hidden', 'true');
      document.documentElement.removeAttribute('data-rack-open');
      setSiblingsInert(false);

      // Complete WebGL/iOS Jetsam teardown when closed (zero idle GPU memory)
      try { frame.src = 'about:blank'; } catch (ignore) {}
      frame.removeAttribute('src');
      frame.removeAttribute('data-loaded-tier');

      document.querySelectorAll('button[data-rack-open]').forEach(function (btn) {
        btn.setAttribute('aria-pressed', 'false');
      });

      var restoreEl = lastTriggerEl;
      lastTriggerEl = null;
      if (restoreEl && typeof restoreEl.focus === 'function') {
        try {
          if (restoreEl.isConnected !== false) restoreEl.focus({ preventScroll: true });
        } catch (ignore) {}
      }
    }

    function switchTier(tier) {
      if (!isOpen) return;
      loadTier(tier);
    }

    frame.addEventListener('load', function () {
      if (!isOpen) return;
      focusFrame();
    });

    document.addEventListener('click', function (ev) {
      var target = ev.target;
      if (!target || typeof target.closest !== 'function') return;

      if (target.closest('[data-rack-close]')) {
        ev.preventDefault();
        close();
        return;
      }
      if (target.closest('[data-rack-retry]')) {
        ev.preventDefault();
        if (isOpen) loadTier(activeTier);
        return;
      }
      if (target.closest('[data-rack-fallback-25d]')) {
        ev.preventDefault();
        if (isOpen) switchTier('tier0');
        return;
      }

      var btn = target.closest('button[data-rack-open]');
      if (!btn) return;
      ev.preventDefault();
      if (isOpen && btn.classList && btn.classList.contains('rackbtn')) {
        close();
      } else {
        lastTriggerEl = btn;
        open(btn.getAttribute('data-rack-tier') || activeTier || 'tier0');
      }
    });

    global.addEventListener('message', function (ev) {
      if (!isOpen) return;
      if (ev.origin !== global.location.origin) return;
      if (!frame.contentWindow || ev.source !== frame.contentWindow) return;
      var msg = ev.data;
      if (!msg || typeof msg !== 'object') return;
      if (typeof msg.token !== 'string' || !activeNavToken || msg.token !== activeNavToken) return;

      if (msg.type === 'wardrobe:rack:ready') {
        handshakeReady = true;
        clearHandshakeTimer();
        setFallbackVisible(false);
        layer.setAttribute('data-rack-ready', '1');
        postInitToFrame();
        hydrateSavedProfileRackAsync(activeNavToken);
      } else if (msg.type === 'wardrobe:rack:state') {
        rememberStateFromMessage(msg);
      } else if (msg.type === 'wardrobe:rack:switch') {
        rememberStateFromMessage(msg);
        switchTier(msg.tier);
      } else if (msg.type === 'wardrobe:rack:close') {
        rememberStateFromMessage(msg);
        close();
      } else if (msg.type === 'wardrobe:rack:wear' && msg.garment) {
        if (wearInFlight) return;
        wearInFlight = true;
        var myWearOpId = ++wearOpSeq;
        activeWearOpId = myWearOpId;
        activeWearGarmentId = typeof msg.garment.id === 'string' && msg.garment.id.trim() ? msg.garment.id.trim() : null;
        if (activeWearGarmentId) {
          selectedId = activeWearGarmentId;
        }
        rememberStateFromMessage(msg);
        var tokenAtWear = activeNavToken;
        var myWearAbort = typeof AbortController === 'function' ? new AbortController() : null;
        activeWearAbort = myWearAbort;
        var wearOptions = {
          signal: myWearAbort ? myWearAbort.signal : undefined,
          isCancelled: function () {
            return !isOpen || tokenAtWear !== activeNavToken || activeWearOpId !== myWearOpId;
          }
        };
        var wearPromise =
          global.ui && typeof global.ui.wearFromRack === 'function'
            ? Promise.resolve(global.ui.wearFromRack(msg.garment, wearOptions))
            : Promise.resolve({ ok: false, code: 'ui_unavailable', message: 'Mirror is still preparing.' });

        wearPromise.then(
          function (res) {
            if (tokenAtWear !== activeNavToken || !isOpen || activeWearOpId !== myWearOpId) return;
            if (activeWearAbort === myWearAbort) activeWearAbort = null;
            activeWearOpId = 0;
            activeWearGarmentId = null;
            var ok = res === true || !!(res && res.ok === true);
            if (ok) {
              wearInFlight = false;
              close();
              // Bring user smoothly to mirror station (leg 0 station) if not already there
              if (global.journey && typeof global.journey.advanceTo === 'function') {
                try {
                  var st = global.journey.state && global.journey.state();
                  if (!st || st.leg !== 0 || !st.station) {
                    global.journey.advanceTo(0);
                  }
                } catch (ignore) {}
              }
            } else {
              wearInFlight = false;
              postToFrame({
                type: 'wardrobe:rack:wear-result',
                token: activeNavToken,
                ok: false,
                code: (res && res.code) || 'wear_failed',
                message: (res && res.message) || 'Could not add piece. Please try again.'
              });
            }
          },
          function (err) {
            if (tokenAtWear !== activeNavToken || !isOpen || activeWearOpId !== myWearOpId) return;
            if (activeWearAbort === myWearAbort) activeWearAbort = null;
            activeWearOpId = 0;
            activeWearGarmentId = null;
            wearInFlight = false;
            postToFrame({
              type: 'wardrobe:rack:wear-result',
              token: activeNavToken,
              ok: false,
              code: 'wear_failed',
              message: (err && err.message) || 'Could not add piece. Please try again.'
            });
          }
        );
      }
    });

    global.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && isOpen) close();
    });

    function syncFromUI(opts) {
      if (!isOpen) return;
      var cancelledWear = !!(opts && (opts.profileChanged || opts.cancelledActiveWear));
      if (cancelledWear) {
        abortActiveWear(true);
      }
      if (opts && opts.profileChanged) {
        materialOverrides = Object.create(null);
        selectedId = null;
        if (activePrepAbort) {
          try { activePrepAbort.abort(); } catch (ignore) {}
          activePrepAbort = null;
        }
      }
      if (!handshakeReady) return;
      postInitToFrame();
      hydrateSavedProfileRackAsync(activeNavToken);
    }

    global.wardrobeRack = {
      version: RACK_VERSION,
      open: open,
      close: close,
      switchTier: switchTier,
      syncFromUI: syncFromUI,
      isOpen: function () { return isOpen; },
      activeTier: function () { return activeTier; },
      activeNavToken: function () { return activeNavToken; },
      getState: function () {
        return {
          isOpen: isOpen,
          activeTier: activeTier,
          activeCapsule: activeCapsule,
          selectedId: selectedId,
          muted: muted,
          handshakeReady: handshakeReady,
          wearInFlight: wearInFlight
        };
      }
    };
  }

  if (document.readyState === 'loading' && !document.querySelector('[data-rack-layer]')) {
    document.addEventListener('DOMContentLoaded', initRackShell);
  } else {
    initRackShell();
  }
})(window);
