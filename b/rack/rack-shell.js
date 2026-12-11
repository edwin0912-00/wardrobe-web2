/* WARDROBE — Dual-Tier 4D WebGL Rack Shell Controller (Phase 4)
 * Lazy-loads Tier-0 (17.8 KB Raw WebGL2 2.5D PBR Relighting) on demand with 0 bytes
 * at initial page load, allows 1-click upgrade to Tier-1 (Three.js PBR + 4-substep XPBD Cloth),
 * and bridges "Wear in mirror" directly into ui.js Step 1 / Mirror.
 */
(function (global) {
  'use strict';

  var RACK_VERSION = '20261211-rack2';
  var TIER_URLS = {
    tier0: 'rack/tier0.html?v=' + RACK_VERSION,
    tier1: 'rack/tier1.html?v=' + RACK_VERSION
  };

  function initRackShell() {
    var layer = document.querySelector('[data-rack-layer]');
    var frame = document.querySelector('[data-rack-frame]');
    if (!layer || !frame) return;

    var isOpen = false;
    var activeTier = 'tier0';

    function open(tier) {
      var targetTier = tier === 'tier1' ? 'tier1' : 'tier0';
      activeTier = targetTier;
      isOpen = true;
      layer.hidden = false;
      layer.setAttribute('aria-hidden', 'false');
      document.documentElement.setAttribute('data-rack-open', '1');
      if (frame.getAttribute('data-loaded-tier') !== targetTier || !frame.getAttribute('src')) {
        frame.src = TIER_URLS[targetTier];
        frame.setAttribute('data-loaded-tier', targetTier);
      }
      document.querySelectorAll('[data-rack-open]').forEach(function (btn) {
        btn.setAttribute('aria-pressed', 'true');
      });
    }

    function close() {
      if (!isOpen) return;
      isOpen = false;
      layer.hidden = true;
      layer.setAttribute('aria-hidden', 'true');
      document.documentElement.removeAttribute('data-rack-open');
      // Release WebGL context completely when closed (zero idle GPU / iOS Jetsam safety)
      frame.removeAttribute('src');
      frame.removeAttribute('data-loaded-tier');
      document.querySelectorAll('[data-rack-open]').forEach(function (btn) {
        btn.setAttribute('aria-pressed', 'false');
      });
    }

    function switchTier(tier) {
      var next = tier === 'tier1' ? 'tier1' : 'tier0';
      activeTier = next;
      frame.src = TIER_URLS[next];
      frame.setAttribute('data-loaded-tier', next);
    }

    document.addEventListener('click', function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('[data-rack-open]') : null;
      if (!btn) return;
      ev.preventDefault();
      if (isOpen && btn.classList.contains('rackbtn')) {
        close();
      } else {
        open(btn.getAttribute('data-rack-tier') || 'tier0');
      }
    });

    global.addEventListener('message', function (ev) {
      if (ev.origin !== global.location.origin) return;
      var msg = ev.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'wardrobe:rack:close') {
        close();
      } else if (msg.type === 'wardrobe:rack:switch') {
        switchTier(msg.tier);
      } else if (msg.type === 'wardrobe:rack:wear' && msg.garment) {
        close();
        if (global.ui && typeof global.ui.wearFromRack === 'function') {
          global.ui.wearFromRack(msg.garment);
        }
        // Bring user smoothly to mirror station (leg 0 station) if not already there
        if (global.journey && typeof global.journey.advanceTo === 'function') {
          try {
            var st = global.journey.state && global.journey.state();
            if (!st || st.leg !== 0 || !st.atStation) {
              global.journey.advanceTo(0);
            }
          } catch (ignore) {}
        }
      }
    });

    global.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && isOpen) close();
    });

    global.wardrobeRack = {
      open: open,
      close: close,
      switchTier: switchTier,
      isOpen: function () { return isOpen; },
      activeTier: function () { return activeTier; }
    };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initRackShell);
  } else {
    initRackShell();
  }
})(window);
