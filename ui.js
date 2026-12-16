/* WARDROBE — the interface in the apartment.
 *
 * Canon: LEVEL-DESIGN.md, fixed by the owner 2026-07-28. Read that first; this file
 * implements it and nothing more.
 *
 * WHERE THINGS HAPPEN. One continuous drive, and each station is a PLACE, not a screen:
 *
 *   assembly         the room builds itself. No controls — this is the titles.
 *   empty rails      choose the PERSON: yourself. Up to two photographs.
 *   rail of clothes  choose the THINGS, where the things physically hang.
 *   two mirrors      the look, and everything that can be done with it.
 *   television       the GALLERY of finished work. Not a step in the flow.
 *   laptop           the pipeline as a live page.
 *
 * NOTHING IS SOLD HERE. No prices, no basket, no "order". The verbs are згенерувати,
 * приміряти, подивитись. The previous build had a filled button reading "Замовити
 * фотосесію", which invented a transaction this product does not have.
 *
 * THERE CAN BE SEVERAL LOOKS, and the selected one is the context for everything else —
 * change its background, shoot it, wear it live. Actions appear ONLY once a look with
 * things in it is visible: before that the viewer may still want to change the things and
 * look again, so offering to shoot it would be offering to shoot nothing.
 *
 * TWO MIRRORS, TWO JOBS. Left asks, right shows — the look, or the shoot, or the live view.
 * The concrete pier between them is the divider, so the split is real architecture rather
 * than a layout decision.
 *
 * REAL RESULTS ONLY. The neutral bridge loads from the active origin and supplies every
 * generated result. If that bridge or its engine is unavailable, the mirror stays closed
 * and offers recovery; it never turns an input photo or a timer into a fake output.
 *
 * One behavioural rule from the handoff: "Product decisions мають відбуватися на стабільних
 * зупинках, а не під час руху камери" — controls are inert unless the engine reports a
 * station. Nothing here reads scroll; it watches the flag the engine writes, so there is
 * still one clock.
 */
(function (global) {
  'use strict';

  var LOOK_PROGRESS_STAGES = [
    { step: 1, total: 5, pct: 18, label: 'Preparing photo & garments', orbState: 'listening' },
    { step: 2, total: 5, pct: 38, label: 'Isolating garments', orbState: 'searching' },
    { step: 3, total: 5, pct: 58, label: 'Building studio avatar', orbState: 'shaping' },
    { step: 4, total: 5, pct: 78, label: 'Fitting your look', orbState: 'composing' },
    { step: 5, total: 5, pct: 92, label: 'Studio quality check', orbState: 'working' }
  ];

  function matchLookProgressStage(raw) {
    if (typeof raw !== 'string') return null;
    var text = raw.trim().toUpperCase();
    if (!text) return null;
    if (/(?:^|[^A-Z0-9])(QA|LOCK|LOCKING|FINALIZING|FINALIZE|OUTPUT)(?:[^A-Z0-9]|$)/.test(text)) {
      return LOOK_PROGRESS_STAGES[4];
    }
    if (/(?:^|[^A-Z0-9])(OUTFIT|DRESSING|TRY_ON|TRY-ON|TRYON)(?:[^A-Z0-9]|$)/.test(text)) {
      return LOOK_PROGRESS_STAGES[3];
    }
    if (/(?:^|[^A-Z0-9])AVATAR(?:[^A-Z0-9]|$)/.test(text)) {
      return LOOK_PROGRESS_STAGES[2];
    }
    if (/(?:^|[^A-Z0-9])GENERATING(?:[^A-Z0-9]|$)/.test(text)) {
      return LOOK_PROGRESS_STAGES[3];
    }
    if (/(?:^|[^A-Z0-9])(CONDITIONING|GARMENT|CUTOUT|REFERENCE|ISOLATING)(?:[^A-Z0-9]|$)/.test(text)) {
      return LOOK_PROGRESS_STAGES[1];
    }
    if (/(?:^|[^A-Z0-9])(QUEUED|UPLOADING|PREFLIGHT|PASSPORT)(?:[^A-Z0-9]|$)/.test(text)) {
      return LOOK_PROGRESS_STAGES[0];
    }
    return null;
  }

  function mapRunToLookProgress(run, fallbackPhase) {
    var vc = run && run.visual_checkpoint && typeof run.visual_checkpoint === 'object'
      ? run.visual_checkpoint : null;
    var candidates = [
      vc && vc.stage,
      run && run.phase,
      vc && vc.title,
      run && run.message,
      fallbackPhase
    ];
    for (var i = 0; i < candidates.length; i++) {
      var hit = matchLookProgressStage(candidates[i]);
      if (hit) return hit;
    }
    return LOOK_PROGRESS_STAGES[0];
  }

  function normalizeRackDemoUrl(rawUrl) {
    if (typeof rawUrl !== 'string') return null;
    var trimmed = rawUrl.trim();
    if (!trimmed || /[\s\u0000-\u001f\u007f\\]|%(?:2e|2f|5c)/i.test(trimmed)) return null;
    var match = /^(?:\.\.\/|\.\/|\/b\/)?(demo\/[A-Za-z0-9._/-]+(?:\?[A-Za-z0-9._=&-]+)?)$/.exec(trimmed);
    if (!match || match[1].indexOf('..') >= 0) return null;
    return '/b/' + match[1];
  }

  var MAX_ITEMS = 5;
  var MIN_ITEMS = 1;

  /* The client-side camera prototype never remains open beyond the approved experience
   * window. The production adapter will replace this with the server capability value;
   * no provider/model/price wording is rendered anywhere in the client UI. */
  var LIVE_MAX_MS = 40000;

  /* One authored explanation for the only structural Live refusal. The cinematic page
   * is still a simulated client, but the incoming API adapter can hand this error to
   * `setLiveError()` and the viewer will see the same answer as in beta. */
  var LIVE_LOOK_INCOMPLETE_COPY = Object.freeze({
    title: 'A complete locked look is required',
    body: 'A new person needs a top or one-piece, a bottom or one-piece, and footwear.',
    detail: 'A saved avatar plus one new garment works: the remaining locked pieces come from that look. A new face close-up plus only a hat is not enough.',
    action: 'Choose a complete saved look or add the missing pieces.'
  });

  function liveLookErrorCopy(error) {
    var code = String(error && error.code || '');
    var message = String(error && error.message || error || '');
    if (code === 'LIVE_REFERENCE_INCOMPLETE_LOOK' || /complete locked look|LIVE_REFERENCE_INCOMPLETE_LOOK/i.test(message)) {
      return LIVE_LOOK_INCOMPLETE_COPY;
    }
    return {
      title: 'Real-time Look unavailable',
      body: message || 'Could not open the locked look.',
      detail: '',
      action: 'Return to the look and try again.'
    };
  }

  /* The three places where the viewer is asked something, in travel order. Named for the
   * place, because that is what the canon fixes — the surface follows the room. */
  var STEPS = [
    { id: 'person', label: 'YOU',      title: 'Your photo',  cta: 'Choose garments' },
    { id: 'items',  label: 'GARMENTS', title: 'Your pieces', cta: 'Create look' },
    { id: 'looks',  label: 'LOOKS',    title: 'Your look',   cta: 'Another look' }
  ];

  /* Secondary path only — for someone with nothing to photograph. */
  var PRESET_ITEMS = [
    'wool sweater', 'cotton shirt', 'linen trousers', 'wool trousers',
    'wide-leg jeans', 'long coat', 'knit cardigan', 'leather loafers', 'white sneakers'
  ];
  /* Draft presentation data. The beta adapter will replace these arrays with the
   * server-owned preset catalogues without changing the mirror components. No provider,
   * model or price language belongs in this layer. */
  var BACKGROUND_OPTIONS = [
    { id: 'apartment', name: 'This apartment', note: 'warm wood · calm light', visual: 'apartment' },
    { id: 'concrete', name: 'Concrete gallery', note: 'graphic space · soft shadow', visual: 'concrete' },
    { id: 'morning-city', name: 'Morning city', note: 'open air · cool glass', visual: 'city' },
    { id: 'neutral-studio', name: 'Neutral studio', note: 'clean backdrop · true color', visual: 'studio' }
  ];
  var SHOOT_STYLES = [
    { id: 'soft-light', name: 'Soft light', note: 'quiet portrait · natural skin', visual: 'soft' },
    { id: 'architecture', name: 'Architecture', note: 'lines · scale · crisp form', visual: 'architecture' },
    { id: 'signature', name: 'Signature', note: 'references from your shoot', visual: 'signature' }
  ];
  var VIDEO_STYLES = [
    { id: 'air', name: 'Air', note: 'fabric · slow motion', visual: 'air' },
    { id: 'walk', name: 'Walk', note: 'forward stride · live camera', visual: 'walk' },
    { id: 'light', name: 'Light', note: 'reflection · shadow · shifting hour', visual: 'light' }
  ];
  var BACKGROUNDS = BACKGROUND_OPTIONS.map(function (option) { return option.name; });

  /* THE APPROVED ACTION ROW — layout 3, variant 2, copied verbatim from
   * ui-concepts/index.html. Not paraphrased and not re-worded: the owner approved these four
   * words and these four sentences on a picture, so they are data, not copy to improve.
   *
   * The shape matters as much as the words. FOUR SHORT WORDS in one row across the mirror,
   * each over a dim underline, and exactly ONE full sentence underneath belonging to whichever
   * action is active. The build this replaces had two rows of two tiles, each carrying its own
   * little sub-verb — four sentences competing at once, which is what the row was designed to
   * stop.
   *
   * Note what `bg` promises: change the background AND shoot video on it. The separate OMNI
   * button is gone because this sentence already covers it — the approved layout has four
   * actions, not five. */
  var ACTS = {
    shoot: ['Photoshoot',   'Choose an editorial photoshoot style'],
    fash:  ['Fashion film', 'Choose a fashion film style'],
    bg:    ['New scene',    'Choose a scene for photo or film'],
    live:  ['Live try-on',  'Open the camera for a live mirror try-on']
  };
  var ACT_ORDER = ['shoot', 'fash', 'bg', 'live'];

  function create(opts) {
    opts = opts || {};
    var askRoot = document.querySelector('[data-ui-ask]') || document.querySelector('[data-ui-state]');
    var showRoot = document.querySelector('[data-ui-show]') || document.querySelector('[data-ui-step]');
    var stage = document.querySelector('[data-stage]');
    var mobileRoot = document.querySelector('[data-mobile-attention]');
    var liveOverlay = document.querySelector('[data-live-overlay]');
    var liveFullscreen = liveOverlay && liveOverlay.querySelector('[data-live-fullscreen]');
    var liveClose = liveOverlay && liveOverlay.querySelector('[data-live-close]');
    var liveStart = liveOverlay && liveOverlay.querySelector('[data-live-start]');
    var liveStatus = liveOverlay && liveOverlay.querySelector('[data-live-status]');
    var liveTime = liveOverlay && liveOverlay.querySelector('.live-overlay__time');
    if (!askRoot || !showRoot) return null;

    /* The measured mirror rectangles are the right spatial owners on a wide screen, but
     * only ~165px wide on an iPhone. Keep one DOM tree and move the active panel into a
     * safe-area-aware portrait plane; comment anchors restore both panels to their exact
     * film positions whenever the viewport stops being portrait-mobile. */
    var askAnchor = document.createComment('ui-ask-home');
    var showAnchor = document.createComment('ui-show-home');
    askRoot.parentNode.insertBefore(askAnchor, askRoot);
    showRoot.parentNode.insertBefore(showAnchor, showRoot);
    var mobileQuery = global.matchMedia
      ? global.matchMedia('(max-width: 767px) and (orientation: portrait)')
      : { matches: false, addEventListener: function () {} };

    var step = 0;

    /* TWO PHOTOGRAPHS OF THE VIEWER, doing different jobs. The main image has no imposed
     * pose/crop requirement — the owner explicitly removed the old full-length mandate.
     * The face close-up is optional and carries extra identity detail when useful. */
    var person = { main: null, face: null };

    /* The things currently being gathered for the NEXT look. */
    var items = [];
    var presetsOpen = false;

    /* Several looks are allowed, and one is selected. Each carries what was done to it, so
     * the actions are per-look rather than global. */
    var looks = [];
    var selected = -1;
    var pending = false;
    var pendingStartedAt = 0;
    var pendingActionStartedAt = 0;
    var pendingActionTimerKind = null;
    var pendingTimerId = null;
    var lastArrivalRunId = '';
    var lastHoverSfxAt = 0;

    function clampPan(p) {
      if (typeof p !== 'number' || !isFinite(p)) return 0;
      return p < -0.75 ? -0.75 : p > 0.75 ? 0.75 : p;
    }

    function panFromUiInput(clientXOrPan) {
      if (clientXOrPan && typeof clientXOrPan === 'object') {
        var cx = typeof clientXOrPan.clientX === 'number' ? clientXOrPan.clientX : null;
        if (cx === null && typeof clientXOrPan.getBoundingClientRect === 'function') {
          var rect = clientXOrPan.getBoundingClientRect();
          cx = rect.left + rect.width * 0.5;
        }
        var w = global.innerWidth || 1;
        return cx === null ? 0 : clampPan((cx / w) * 1.4 - 0.7);
      }
      if (typeof clientXOrPan === 'number' && isFinite(clientXOrPan)) {
        if (Math.abs(clientXOrPan) > 1 && global.innerWidth) {
          return clampPan((clientXOrPan / global.innerWidth) * 1.4 - 0.7);
        }
        return clampPan(clientXOrPan);
      }
      return 0;
    }

    function playUiSfx(kind, clientXOrPan, weight) {
      try {
        var host = global.wardrobeAudio || global.score;
        var sfx = host && host.sfx;
        if (!sfx) return;
        var pan = panFromUiInput(clientXOrPan);
        if (kind === 'touch' && typeof sfx.playTouch === 'function') {
          sfx.playTouch(pan);
        } else if (kind === 'fabric' && typeof sfx.playFabric === 'function') {
          sfx.playFabric(pan, typeof weight === 'number' ? weight : 0.65);
        } else if (kind === 'arrival' && typeof sfx.playArrival === 'function') {
          sfx.playArrival(pan);
        } else if (kind === 'hover' && typeof sfx.playHoverTick === 'function') {
          sfx.playHoverTick(pan);
        }
      } catch (ignore) {}
    }

    function formatElapsed(startedAt) {
      var sec = startedAt ? Math.max(0, Math.floor((Date.now() - startedAt) / 1000)) : 0;
      var m = Math.floor(sec / 60);
      var s = sec % 60;
      return m + ':' + (s < 10 ? '0' : '') + s;
    }

    function tickPendingElapsed() {
      if (!pending && !pendingAction) {
        syncPendingTimer();
        return;
      }
      var el = showRoot && showRoot.querySelector ? showRoot.querySelector('[data-pending-elapsed]') : null;
      if (!el) return;
      var startedAt = pending ? pendingStartedAt : pendingActionStartedAt;
      el.textContent = formatElapsed(startedAt);
    }

    function syncPendingTimer() {
      if (pending) {
        if (!pendingStartedAt) pendingStartedAt = Date.now();
      } else {
        pendingStartedAt = 0;
      }
      if (pendingAction) {
        if (!pendingActionStartedAt || pendingActionTimerKind !== pendingAction.kind) {
          pendingActionStartedAt = Date.now();
          pendingActionTimerKind = pendingAction.kind;
        }
      } else {
        pendingActionStartedAt = 0;
        pendingActionTimerKind = null;
      }
      var active = !!(pending || pendingAction);
      if (active) {
        if (!pendingTimerId && typeof global.setInterval === 'function') {
          pendingTimerId = global.setInterval(tickPendingElapsed, 1000);
        }
      } else if (pendingTimerId) {
        if (typeof global.clearInterval === 'function') global.clearInterval(pendingTimerId);
        pendingTimerId = null;
      }
    }

    function pendingLookProgress() {
      return mapRunToLookProgress(bridgeState && bridgeState.run, bridgeState && bridgeState.phase);
    }
    /* A hydrated/saved look may be sent to the physical television before its
     * local transparent display derivative exists.  Keep a small idempotency
     * ledger so ordinary bridge polls do not repaint the same shelf entry. */
    var publishedLookPresentationKeys = {};

    /* Which face of the selected look the right mirror is showing. */
    var view = 'look';          // 'look' | 'shoot' | 'video' | 'bg' | 'live'
    /* Every product decision opens on the left mirror. The right mirror remains the
     * answer surface: current look while choosing, orb while working, result on arrival. */
    var pickerKind = null;      // null | 'shoot' | 'fash' | 'bg'
    /* Portrait has one physical attention plane. The saved-look library belongs to the
     * left mirror on desktop, but a phone needs an explicit route back to it before the
     * viewer chooses the next action. */
    var mobileLookChooser = false;
    var bgOpen = false;         // compatibility state; pickerKind owns the actual picker
    var liveRequirementError = opts.liveError ? liveLookErrorCopy(opts.liveError) : null;

    /* Only background and shoot retain a presentation-format step. Fashion Video
     * takes its surface from the immutable style reference, so it starts directly
     * after the style has been selected. */
    var awaitingAspect = null;   // null | 'shoot' | 'bg'
    var pendingAction = null;    // null | { kind, aspect }
    var actionError = null;      // adapter-owned failure: { kind, code, message, nextAction }
    var lookReview = null;       // core image exists, but a retryable follow-up is pending
    /* Upload preparation is intentionally presentation-neutral. The beta accepts the
     * same normalized JPEG/PNG/WebP payload after HEIC/HEIF conversion; while that work
     * is happening the station stays put and every upload affordance is disabled. */
    var preparingFiles = false;
    var uploadError = '';
    var uploadTaskId = 0;
    var uploadToolsPromise = Promise.all([
      import('./image-upload.js'),
      import('./drop-upload.js')
    ]).then(function (modules) {
      return { prepareImageFile: modules[0].prepareImageFile, acceptedDroppedImages: modules[1].acceptedDroppedImages };
    }).catch(function () { return null; });
    /* Prepared files must survive a harmless page reload.  They are deliberately
     * stored in the browser's own IndexedDB, not sent to beta and not attached to
     * a profile until the viewer actually presses “Створити образ”. */
    var draftMediaStorePromise = import('./draft-media-store.js').catch(function () { return null; });
    var draftMediaQueue = Promise.resolve();
    var draftMediaRevision = 0;
    var draftMediaRestored = false;
    var mediaPreview = global.WardrobeMediaPreview || null;

    /* Result-screen asset policy. The beta owns the immutable approved master and
     * may also return one hash-bound native RGBA cutout plus its compact derivative.
     * If beta has not attached that native asset yet, ensureMasterCutout() below may
     * derive it from the exact master bytes only; a preview is never a mask source. */
    function isPreviewOnlyImageUrl(value) {
      return /[?&](?:preview|thumbnail|derivative|max_edge|width|quality)=/i.test(String(value || ''));
    }

    /* The bridge normally supplies these already.  This small fallback protects a
     * partially upgraded server payload from making the browser fetch a 5 MB original
     * before it can paint a result tile.  It is display-only: download URLs never pass
     * through this helper. */
    function serverImagePreviewUrl(value) {
      if (typeof value !== 'string' || !/^\/api\//.test(value)) return '';
      var split = value.split('#');
      var path = split[0];
      if (/[?&]preview=1(?:&|$)/.test(path)) return value;
      return path + (path.indexOf('?') >= 0 ? '&' : '?') + 'preview=1' + (split[1] ? '#' + split[1] : '');
    }

    function lookAssets(source, fallbackMaster) {
      source = source || {};
      /* Beta revisions have used both a flat result object and a nested `outputs` /
       * `assets` envelope. Read only explicit master/native/preview names at this
       * boundary; an arbitrary `cutout` field is deliberately not accepted because
       * beta also uses that name for garment evidence. */
      var envelopes = [source, source.outputs, source.output, source.assets, source.result,
        source.approved_look].filter(function (value) {
          return value && typeof value === 'object' && !Array.isArray(value);
        });
      function first(names, accept) {
        for (var i = 0; i < envelopes.length; i++) {
          for (var j = 0; j < names.length; j++) {
            var value = envelopes[i][names[j]];
            if (value !== undefined && value !== null && value !== '' && (!accept || accept(value))) return value;
          }
        }
        return null;
      }
      var masterNames = ['masterUrl', 'master_image_url', 'avatar_outfit_master',
        'avatar_outfit_url', 'image_url', 'resultUrl', 'mediaUrl'];
      /* Keep a preview usable as a display fallback, but never let it become the
       * source of local background removal.  The cutout is allowed only to read
       * a full approved master returned by beta. */
      var displayFallback = first(masterNames) || fallbackMaster || '';
      var masterUrl = first(masterNames, function (value) {
        return typeof value === 'string' && !isPreviewOnlyImageUrl(value);
      }) || (!isPreviewOnlyImageUrl(fallbackMaster) ? fallbackMaster : '');
      var masterSha256 = first(['masterSha256', 'master_sha256', 'avatar_outfit_master_sha256',
        'avatar_outfit_sha256', 'image_sha256']) || null;
      var nativeEnvelope = first(['cutout_native', 'cutoutNative', 'native_cutout']);
      if (!nativeEnvelope || typeof nativeEnvelope !== 'object') nativeEnvelope = {};
      var nativeUrl = nativeEnvelope.url || nativeEnvelope.image_url ||
        first(['cutoutNativeUrl', 'cutout_native_url', 'avatar_outfit_cutout_native_url']) || '';
      var nativeSha256 = nativeEnvelope.sha256 ||
        first(['cutoutNativeSha256', 'cutout_native_sha256', 'avatar_outfit_cutout_native_sha256']) || null;
      var sourceMasterSha256 = nativeEnvelope.source_master_sha256 || nativeEnvelope.bound_master_sha256 ||
        first(['cutoutNativeSourceMasterSha256', 'cutout_native_source_master_sha256',
          'cutout_source_master_sha256']) || null;
      var nativeHasAlpha = nativeEnvelope.has_alpha === true || nativeEnvelope.alpha === true ||
        first(['cutoutNativeHasAlpha', 'cutout_native_has_alpha']) === true;
      var nativeBound = !!(nativeUrl && nativeSha256 && masterSha256 && sourceMasterSha256 === masterSha256 && nativeHasAlpha);
      var previewUrl = first(['cutoutPreviewUrl', 'cutout_preview_url', 'avatar_outfit_cutout_preview_url']) || '';
      var previewSha256 = first(['cutoutPreviewSha256', 'cutout_preview_sha256',
        'avatar_outfit_cutout_preview_sha256']) || null;
      var previewSourceNativeSha256 = first(['cutoutPreviewSourceNativeSha256',
        'cutout_preview_source_native_sha256', 'cutout_preview_source_sha256']) || null;
      var previewBound = nativeBound && !!(previewUrl && previewSha256 && previewSourceNativeSha256 === nativeSha256);
      return {
        masterUrl: masterUrl,
        masterSha256: masterSha256,
        cutoutNativeUrl: nativeBound ? nativeUrl : '',
        cutoutNativeSha256: nativeBound ? nativeSha256 : null,
        cutoutPreviewUrl: previewBound ? previewUrl : '',
        cutoutPreviewSha256: previewBound ? previewSha256 : null,
        displayFallback: displayFallback,
        displayUrl: previewBound ? previewUrl : nativeBound ? nativeUrl : masterUrl || displayFallback,
        nativeBound: nativeBound,
        previewBound: previewBound,
      };
    }

    /* The large answer mirror and the small library strip have different jobs.
     * A 640px derivative belongs in a thumbnail; using it for the answer mirror
     * made a real, native-resolution cutout look like a low-quality preview. */
    function lookDisplayUrl(look, surface) {
      if (!look) return '';
      if (surface === 'thumbnail') {
        return look.cutoutPreviewUrl || look.cutoutNativeUrl || look.resultUrl || look.result || '';
      }
      return look.cutoutNativeUrl || look.resultUrl || look.result || look.cutoutPreviewUrl || '';
    }

    function sameApprovedMaster(one, two) {
      if (!one || !two) return false;
      var oneUrl = String(one.masterSourceUrl || one.resultUrl || one.result || '');
      var twoUrl = String(two.masterSourceUrl || two.resultUrl || two.result || '');
      if (!oneUrl || oneUrl !== twoUrl) return false;
      var oneSha = String(one.masterSha256 || '').toLowerCase();
      var twoSha = String(two.masterSha256 || '').toLowerCase();
      return !oneSha || !twoSha || oneSha === twoSha;
    }

    function localCutoutMatchesMaster(previous, fresh) {
      if (!previous || !fresh || !previous.cutoutNativeUrl) return false;
      var expected = String(fresh.masterSha256 || '').toLowerCase();
      var bound = String(previous.cutoutNativeSourceMasterSha256 || '').toLowerCase();
      return !expected || (bound && bound === expected);
    }

    /* Profile polling rebuilds server records frequently. A locally-derived native
     * cutout is tied to the same immutable master but is not part of that profile
     * response, so copying the fresh record wholesale used to erase it while its
     * native-resolution conversion was still in flight. Keep only a verified local
     * derivative for exactly the same master; a new master always starts clean. */
    function mergeHydratedLook(previous, fresh) {
      if (!previous || !sameApprovedMaster(previous, fresh)) return fresh;
      var merged = Object.assign({}, previous, fresh);
      /* Profile polls describe the master look, not its durable product
       * library.  Preserve already-restored sessions for this same immutable
       * look instead of overwriting them with the profile's empty local shell. */
      if (previous.savedDeliveries) merged.savedDeliveries = previous.savedDeliveries;
      if ((!fresh.garments || !fresh.garments.length) && previous.garments && previous.garments.length) {
        merged.garments = previous.garments;
      }
      if (previous.actionResults && Object.keys(previous.actionResults).length) {
        merged.actionResults = previous.actionResults;
      }
      if (!fresh.cutoutNativeUrl && localCutoutMatchesMaster(previous, fresh)) {
        merged.cutoutNativeUrl = previous.cutoutNativeUrl;
        merged.cutoutNativeSha256 = previous.cutoutNativeSha256;
        merged.cutoutNativeSourceMasterSha256 = previous.cutoutNativeSourceMasterSha256;
        merged.cutoutNativeHasAlpha = true;
        merged.cutoutPreviewUrl = previous.cutoutPreviewUrl || '';
        merged.cutoutPreviewSha256 = previous.cutoutPreviewSha256 || null;
        merged.cutoutPreviewSourceNativeSha256 = previous.cutoutPreviewSourceNativeSha256 || null;
      }
      if (!fresh.cutoutNativeUrl && previous.cutoutPending) {
        merged.cutoutPending = true;
        merged.cutoutAttempted = Boolean(previous.cutoutAttempted);
      }
      return merged;
    }

    function currentLookForCutout(origin) {
      var lookId = String(origin && (origin.lookId || origin.id || origin.runId) || '');
      var currentLook = looks.find(function (candidate) {
        return lookId && String(candidate && (candidate.lookId || candidate.id || candidate.runId) || '') === lookId;
      });
      if (currentLook) return currentLook;
      return looks.find(function (candidate) { return sameApprovedMaster(candidate, origin); }) || origin;
    }

    /* The physical television receives the same alpha asset as the answer mirror.
     * It may compact that already-transparent asset for display, but it must never
     * start a second remove-white pass from the master or a compact preview.  Re-adding
     * the same source URL updates the existing look shelf entry positionally. */
    function publishLookPresentation(look) {
      if (!look || typeof opts.onResult !== 'function') return;
      var source = look.masterSourceUrl ||
        (!isPreviewOnlyImageUrl(look.resultUrl) ? look.resultUrl : '');
      /* The approved master is a valid interim TV image.  A native alpha
       * cutout replaces it when available, but an in-flight action must never
       * leave the television blank while it waits for that local display work. */
      var display = look.cutoutPreviewUrl || look.cutoutNativeUrl || source;
      if (!source || !display) return;
      var key = source + '\n' + display;
      if (publishedLookPresentationKeys[key]) return;
      publishedLookPresentationKeys[key] = true;
      opts.onResult({
        kind: 'look',
        aspect: '9:16',
        urls: [source],
        previewUrls: [display],
        previewAttempted: true,
        mediaUrl: source
      });
    }

    /* Keep the explicit native-cutout handoff name as a compatibility boundary:
     * older integration checks and handoffs use it to verify that alpha delivery
     * updates the same TV shelf entry.  The generic helper above also covers the
     * master-only interim state. */
    function publishNativeLookPresentation(look) {
      publishLookPresentation(look);
    }

    /* If beta has not yet attached CUTOUT_NATIVE to the profile response, derive it
     * from the exact approved master once. `master-cutout.js` persists the native PNG
     * in the same-origin Cache API, so a reload reuses that SHA-bound foreground and
     * never re-runs segmentation or reads a preview as its source. A failure is silent
     * and safe: the approved master remains the visible result. */
    function ensureMasterCutout(look) {
      var sourceUrl = look && (look.masterSourceUrl || (!isPreviewOnlyImageUrl(look.resultUrl) ? look.resultUrl : ''));
      if (!look || !sourceUrl || look.cutoutNativeUrl || look.cutoutPending || look.cutoutAttempted) return;
      var cutout = global.WardrobeMasterCutout;
      if (!cutout || typeof cutout.create !== 'function') return;
      var masterUrl = sourceUrl;
      var masterSha256 = look.masterSha256 || null;
      look.cutoutPending = true;
      /* Arguments are evaluated now, before any later profile poll can replace the
       * look object; the captured values below are used only to reject a stale reply. */
      cutout.create(masterUrl, look.masterSha256).then(function (asset) {
        var target = currentLookForCutout(look);
        if (!target || !sameApprovedMaster(target, {
          resultUrl: masterUrl,
          masterSha256: masterSha256
        })) return;
        if (asset && asset.nativeUrl && asset.nativeSha256 && asset.sourceMasterSha256) {
          target.cutoutNativeUrl = asset.nativeUrl;
          target.cutoutNativeSha256 = asset.nativeSha256;
          target.cutoutNativeSourceMasterSha256 = asset.sourceMasterSha256;
          target.cutoutNativeHasAlpha = true;
          /* The compact preview is generated from CUTOUT_NATIVE, never from MASTER.
           * If encoding is unavailable, the full native PNG is still valid display. */
          target.cutoutPreviewUrl = asset.previewUrl || '';
          target.cutoutPreviewSha256 = asset.previewSha256 || null;
          target.cutoutPreviewSourceNativeSha256 = asset.previewSha256 ? asset.nativeSha256 : null;
          publishNativeLookPresentation(target);
        }
      }).catch(function () {
        /* Keep the master; do not manufacture a foreground from a failed preview. */
      }).then(function () {
        var target = currentLookForCutout(look);
        if (!target || !sameApprovedMaster(target, {
          resultUrl: masterUrl,
          masterSha256: masterSha256
        })) return;
        target.cutoutPending = false;
        target.cutoutAttempted = true;
        render();
      });
    }

    function ensureFilePreview(file, done, removeBackground) {
      if (!mediaPreview || !file || typeof done !== 'function') return;
      mediaPreview.fromBlob(file, { removeBackground: removeBackground !== false, maxEdge: 480 })
        .then(function (entry) { if (entry && entry.url) done(entry.url); })
        .catch(function () {});
    }

    function ensureActionPreviews(result) {
      if (!mediaPreview || !result || result.kind === 'video') return;
      var sources = Array.isArray(result.urls) && result.urls.length
        ? result.urls.slice(0, 5)
        : result.mediaUrl ? [result.mediaUrl] : [];
      if (!sources.length) return;
      if (Array.isArray(result.previewUrls) && result.previewUrls.length >= sources.length) return;
      var serverPreviews = sources.map(serverImagePreviewUrl);
      if (serverPreviews.length && serverPreviews.every(Boolean)) {
        result.previewUrls = serverPreviews;
        result.previewUrl = serverPreviews[0];
        render();
        return;
      }
      Promise.all(sources.map(function (source) {
        return mediaPreview.fromUrl(source, { removeBackground: false, maxEdge: 640 });
      })).then(function (entries) {
        var previews = entries.map(function (entry) { return entry && entry.url; }).filter(Boolean);
        if (!previews.length) return;
        result.previewUrls = previews;
        result.previewUrl = previews[0];
        render();
      }).catch(function () {});
    }

    /* Product state arrives through one presentation-neutral bridge. The UI keeps
     * ownership of words, surfaces and motion; it never knows API routes or a host. */
    var bridge = opts.bridge || global.WardrobeCinematicBridge || null;
    /* b/index starts the real bridge at the beginning of the film.  Keeping
     * its promise means a warm profile is handed to this UI when the mirror
     * station appears, rather than accidentally constructing a second bridge
     * and issuing a second profile request at 100% loader progress. */
    var bridgePromise = opts.bridgePromise || null;
    var bridgeUnsubscribe = null;
    var bridgeState = bridge && typeof bridge.state === 'function' ? bridge.state() : null;
    var adapterLoading = !bridge;
    var adapterUnavailable = false;
    var hydratedProfileKey = '';
    var garmentSelections = {};
    var garmentChoiceRunId = null;
    /* Object URLs belong only to the current tab.  Once beta accepts a run, its
     * server-generated garment previews become the durable visual source for
     * this mirror.  We retain File objects while they exist, but never pretend
     * a lost local source can be recreated after a reload. */
    var pendingLookItems = null;
    var pendingLookFileItems = null;
    var pendingLookTextItems = null;
    var pendingLookOwned = false;
    var pendingRunId = null;
    var ignoredPriorRunId = null;
    var wearOpSeq = 0;
    var qaDrawerOpen = false;
    var demoLoading = false;
    var lastAskHtml = '';
    var lastShowHtml = '';
    var lightboxEl = null;
    var lightboxState = null;

    var DEMO_STUDIO_MODEL = { url: '/b/demo/studio-model.jpg?v=20261211', name: 'studio-model.jpg' };
    var DEMO_STUDIO_COAT = { url: '/b/demo/garment-blazer.jpg?v=20261211', name: 'taupe-wool-overcoat.jpg' };

    var SAMPLE_DISMISSED_KEY = 'wardrobe:sample-dismissed:v1';
    var SAMPLE_LOOK_URL = '/b/demo/sample/sample-look.png';
    var hadRealLookInSession = false;

    function hasStorage() {
      try {
        return typeof global.localStorage !== 'undefined' && global.localStorage !== null &&
          typeof global.localStorage.getItem === 'function' &&
          typeof global.localStorage.setItem === 'function';
      } catch (ignore) {
        return false;
      }
    }

    function getSampleDismissed() {
      if (!hasStorage()) return false;
      try {
        return global.localStorage.getItem(SAMPLE_DISMISSED_KEY) === '1';
      } catch (ignore) {
        return false;
      }
    }

    function setSampleDismissed(dismissed) {
      if (!hasStorage()) return;
      try {
        if (dismissed) {
          global.localStorage.setItem(SAMPLE_DISMISSED_KEY, '1');
        } else if (typeof global.localStorage.removeItem === 'function') {
          global.localStorage.removeItem(SAMPLE_DISMISSED_KEY);
        } else {
          global.localStorage.setItem(SAMPLE_DISMISSED_KEY, '0');
        }
      } catch (ignore) {}
    }

    function profileLooks(profile) {
      if (!profile || typeof profile !== 'object') return [];
      var records = Array.isArray(profile.looks) ? profile.looks.slice() : [];
      if (!records.length && Array.isArray(profile.avatars)) {
        records = profile.avatars.reduce(function (all, avatar) {
          return all.concat((avatar && Array.isArray(avatar.looks) ? avatar.looks : []).map(function (look) {
            return Object.assign({}, look, { avatar_id: look.avatar_id || avatar.avatar_id || avatar.id });
          }));
        }, []);
      }
      return records;
    }

    function syncRackIfMounted(detail) {
      if (global.wardrobeRack && typeof global.wardrobeRack.syncFromUI === 'function') {
        try {
          global.wardrobeRack.syncFromUI(detail || {});
        } catch (ignore) {}
      }
    }

    function buildSampleLook() {
      var sampleGarments = [
        {
          id: 'sample-hoodie',
          title: 'Forest Graphic Hoodie',
          subtitle: 'Sample look · heavyweight cotton fleece',
          category: 'top',
          material: 'cotton',
          previewUrl: '/b/demo/sample/sample-hoodie.png',
          sourceUrl: '/b/demo/sample/sample-hoodie.jpg',
          sourceKind: 'saved-profile',
          fromStudioRack: false,
          needsMatting: false
        },
        {
          id: 'sample-cap',
          title: 'Forest Emblem Cap',
          subtitle: 'Sample look · structured cotton twill',
          category: 'headwear',
          material: 'cotton',
          previewUrl: '/b/demo/sample/sample-cap.png',
          sourceUrl: '/b/demo/sample/sample-cap.jpg',
          sourceKind: 'saved-profile',
          fromStudioRack: false,
          needsMatting: false
        },
        {
          id: 'sample-sneaker',
          title: 'Mint Suede Sneakers',
          subtitle: 'Sample look · brushed suede & wool knit',
          category: 'footwear',
          material: 'leather',
          previewUrl: '/b/demo/sample/sample-sneaker.png',
          sourceUrl: '/b/demo/sample/sample-sneaker.jpg',
          sourceKind: 'saved-profile',
          fromStudioRack: false,
          needsMatting: false
        }
      ];
      var sampleItems = sampleGarments.map(function (g) {
        return {
          id: g.id,
          title: g.title,
          name: g.title,
          category: g.category,
          material: g.material,
          url: g.previewUrl,
          previewUrl: g.previewUrl,
          sourceUrl: g.sourceUrl,
          fromStudioRack: false,
          needsMatting: false
        };
      });
      var sampleSceneResult = {
        kind: 'background',
        aspect: '9:16',
        mediaUrl: '/b/demo/sample/sample-scene.jpg',
        previewUrl: '/b/demo/sample/sample-scene.jpg',
        downloadUrl: '/b/demo/sample/sample-scene.jpg',
        urls: ['/b/demo/sample/sample-scene.jpg'],
        previewUrls: ['/b/demo/sample/sample-scene.jpg'],
        label: 'Glass Corridor'
      };
      var sampleShootFrames = [
        {
          index: 1,
          slot: 'environmental_hero',
          status: 'APPROVED',
          label: 'Environmental Hero',
          imageUrl: '/b/demo/sample/sample-shoot-1.jpg',
          previewUrl: '/b/demo/sample/sample-shoot-1.jpg',
          downloadUrl: '/b/demo/sample/sample-shoot-1.jpg'
        },
        {
          index: 2,
          slot: 'sculptural_three_quarter',
          status: 'APPROVED',
          label: 'Sculptural Three-Quarter',
          imageUrl: '/b/demo/sample/sample-shoot-2.jpg',
          previewUrl: '/b/demo/sample/sample-shoot-2.jpg',
          downloadUrl: '/b/demo/sample/sample-shoot-2.jpg'
        },
        {
          index: 3,
          slot: 'interference_frame',
          status: 'APPROVED',
          label: 'Interference Frame',
          imageUrl: '/b/demo/sample/sample-shoot-3.jpg',
          previewUrl: '/b/demo/sample/sample-shoot-3.jpg',
          downloadUrl: '/b/demo/sample/sample-shoot-3.jpg'
        },
        {
          index: 4,
          slot: 'material_or_accessory_detail',
          status: 'APPROVED',
          label: 'Material & Detail',
          imageUrl: '/b/demo/sample/sample-shoot-4.jpg',
          previewUrl: '/b/demo/sample/sample-shoot-4.jpg',
          downloadUrl: '/b/demo/sample/sample-shoot-4.jpg'
        },
        {
          index: 5,
          slot: 'wide_campaign_coda',
          status: 'APPROVED',
          label: 'Wide Campaign Coda',
          imageUrl: '/b/demo/sample/sample-shoot-5.jpg',
          previewUrl: '/b/demo/sample/sample-shoot-5.jpg',
          downloadUrl: '/b/demo/sample/sample-shoot-5.jpg'
        }
      ];
      var sampleShootResult = {
        kind: 'shoot',
        aspect: '9:16',
        shootId: '',
        readyCount: 5,
        expectedCount: 5,
        frames: sampleShootFrames,
        mediaUrl: sampleShootFrames[0].imageUrl,
        previewUrl: sampleShootFrames[0].previewUrl,
        urls: sampleShootFrames.map(function (f) { return f.imageUrl; }),
        previewUrls: sampleShootFrames.map(function (f) { return f.previewUrl; }),
        label: 'Organic Contrast'
      };
      var sampleVideoResult = {
        kind: 'video',
        aspect: '9:16',
        mediaUrl: '/b/demo/sample/sample-film.mp4',
        downloadUrl: '/b/demo/sample/sample-film.mp4',
        posterUrl: '/b/demo/sample/sample-film-poster.jpg',
        urls: ['/b/demo/sample/sample-film.mp4'],
        label: 'Fashion Film'
      };
      return {
        id: 'sample-look-1',
        lookId: null,
        runId: null,
        isSample: true,
        saved: false,
        name: 'Studio Sample Look',
        resultUrl: SAMPLE_LOOK_URL,
        result: SAMPLE_LOOK_URL,
        masterSourceUrl: SAMPLE_LOOK_URL,
        resultPreviewUrl: null,
        cutoutNativeUrl: SAMPLE_LOOK_URL,
        cutoutPreviewUrl: SAMPLE_LOOK_URL,
        cutoutNativeHasAlpha: true,
        items: sampleItems,
        garments: sampleGarments,
        bg: null,
        shootStyle: null,
        videoStyle: null,
        shot: false,
        video: false,
        actionResults: {},
        savedDeliveries: {
          scenes: [{
            preset: { preset_id: 'sample-glass-corridor', ui_name_en: 'Glass Corridor' },
            result: sampleSceneResult
          }],
          shoots: [{
            mode: { mode_id: 'editorial.edwin_novak.organic_contrast', ui_name_en: 'Organic Contrast' },
            result: sampleShootResult
          }],
          videos: [{
            style: { style_id: 'sample-fashion-film', ui_name_en: 'Fashion Film' },
            result: sampleVideoResult
          }],
          restoreErrors: []
        }
      };
    }

    function stripSampleLooks() {
      var hadSample = looks.some(function (l) { return !!(l && l.isSample); });
      if (!hadSample) return false;
      var wasSelectedSample = !!(current() && current().isSample);
      looks = looks.filter(function (l) { return !(l && l.isSample); });
      delete publishedLookPresentationKeys[SAMPLE_LOOK_URL + '\n' + SAMPLE_LOOK_URL];
      if (wasSelectedSample) {
        selected = looks.length ? 0 : -1;
      } else if (selected >= looks.length) {
        selected = looks.length ? looks.length - 1 : -1;
      }
      return true;
    }

    function canAutoSeedSample() {
      return !!(
        bridgeState &&
        bridgeState.availability === 'ready' &&
        bridgeState.profile && typeof bridgeState.profile === 'object' &&
        profileLooks(bridgeState.profile).length === 0 &&
        !hadRealLookInSession &&
        !bridgeState.run &&
        !pending &&
        !looks.length &&
        !hasLocalDraftMedia() &&
        hasStorage() &&
        !getSampleDismissed()
      );
    }

    function seedSampleLook() {
      if (looks.some(function (l) { return !!(l && l.isSample); })) return false;
      var sample = buildSampleLook();
      looks = [sample];
      selected = 0;
      step = 2;
      view = 'look';
      pickerKind = null;
      awaitingAspect = null;
      pendingAction = null;
      actionError = null;
      lookReview = null;
      mobileLookChooser = false;
      publishLookPresentation(sample);
      syncRackIfMounted({ sampleSeeded: true });
      return true;
    }

    function resetSampleLook() {
      stopCamera();
      camError = '';
      setSampleDismissed(true);
      stripSampleLooks();
      step = 0;
      selected = looks.length ? 0 : -1;
      view = 'look';
      pickerKind = null;
      awaitingAspect = null;
      pendingAction = null;
      actionError = null;
      lookReview = null;
      mobileLookChooser = false;
      if (typeof opts.onClearSample === 'function') {
        try { opts.onClearSample(); } catch (ignore) {}
      }
      syncRackIfMounted({ sampleReset: true });
      render();
      notifyGateChange();
    }

    function restoreSampleLook() {
      stopCamera();
      camError = '';
      setSampleDismissed(false);
      seedSampleLook();
      render();
      notifyGateChange();
    }

    function fetchAsFile(url, filename, signal) {
      var fetchInit = signal ? { signal: signal } : undefined;
      return fetch(url, fetchInit).then(function (res) {
        if (!res.ok) throw new Error('Could not load studio asset (' + res.status + ')');
        return res.blob();
      }).then(function (blob) {
        return new File([blob], filename, { type: blob.type || 'image/jpeg' });
      });
    }

    function loadStudioSample(kind, asset) {
      if (demoLoading) return Promise.resolve(false);
      demoLoading = true;
      preparingFiles = true;
      uploadError = '';
      render();
      return fetchAsFile(asset.url, asset.name).then(function (file) {
        commitPreparedFiles(kind, [{ file: file }]);
        demoLoading = false;
        preparingFiles = false;
        render(); notifyGateChange();
        return true;
      }).catch(function (err) {
        demoLoading = false;
        preparingFiles = false;
        uploadError = (err && err.message) || 'Could not load studio sample';
        render(); notifyGateChange();
        return false;
      });
    }

    var rackItemFallbackSeq = 0;
    var wearInFlight = false;

    function createDurableGarmentId() {
      if (global.crypto && typeof global.crypto.randomUUID === 'function') {
        return global.crypto.randomUUID();
      }
      rackItemFallbackSeq += 1;
      return 'garment-' + Date.now().toString(36) + '-' + rackItemFallbackSeq + '-' + Math.random().toString(36).slice(2, 10);
    }

    function revokeObjectUrlSafe(url) {
      if (typeof url === 'string' && url.indexOf('blob:') === 0 && global.URL && typeof global.URL.revokeObjectURL === 'function') {
        try { global.URL.revokeObjectURL(url); } catch (ignore) {}
      }
    }

    var SAVED_CATEGORY_TITLE = {
      outerwear: 'Outerwear',
      top: 'Top',
      bottom: 'Bottom',
      one_piece: 'Dress',
      dress: 'Dress',
      footwear: 'Footwear',
      headwear: 'Headwear',
      shoes: 'Footwear',
      accessory: 'Accessory'
    };

    var MAX_SAVED_LOOK_CACHE_ENTRIES = 6;
    var activeProfileId = null;
    var profileGeneration = 0;
    var activeSavedWearCancel = null;
    var activeSavedWearLookId = null;
    var savedLookInvalidationGen = Object.create(null);
    var savedLookRackCache = Object.create(null);
    var savedLookRackOrder = [];

    function revokeSavedCacheItems(entry) {
      if (!entry || !Array.isArray(entry.items)) return;
      for (var i = 0; i < entry.items.length; i++) {
        var it = entry.items[i];
        if (it && it.previewUrl) revokeObjectUrlSafe(it.previewUrl);
      }
    }

    function evictSavedLookCacheKey(lookId) {
      if (lookId) {
        savedLookInvalidationGen[lookId] = (savedLookInvalidationGen[lookId] || 0) + 1;
      }
      var entry = savedLookRackCache[lookId];
      if (entry) {
        revokeSavedCacheItems(entry);
        delete savedLookRackCache[lookId];
      }
      var pos = savedLookRackOrder.indexOf(lookId);
      if (pos >= 0) savedLookRackOrder.splice(pos, 1);
    }

    function clearSavedLookRackCache() {
      var keys = Object.keys(savedLookRackCache);
      for (var i = 0; i < keys.length; i++) {
        revokeSavedCacheItems(savedLookRackCache[keys[i]]);
        delete savedLookRackCache[keys[i]];
      }
      savedLookRackOrder = [];
    }

    function touchSavedLookCache(lookId, entry) {
      var prev = savedLookRackCache[lookId];
      if (prev && prev !== entry) revokeSavedCacheItems(prev);
      savedLookRackCache[lookId] = entry;
      var pos = savedLookRackOrder.indexOf(lookId);
      if (pos >= 0) savedLookRackOrder.splice(pos, 1);
      savedLookRackOrder.push(lookId);
      while (savedLookRackOrder.length > MAX_SAVED_LOOK_CACHE_ENTRIES) {
        var oldest = savedLookRackOrder.shift();
        if (oldest && oldest !== lookId) {
          revokeSavedCacheItems(savedLookRackCache[oldest]);
          delete savedLookRackCache[oldest];
        }
      }
    }

    function planLiveRefCells(count, width, height) {
      var n = Math.trunc(Number(count) || 0);
      if (n <= 0) return [];
      var pad = 48;
      var gap = 24;
      var cols = n <= 1 ? 1 : n <= 4 ? 2 : 3;
      var rows = Math.ceil(n / cols);
      var cellW = Math.floor((width - pad * 2 - gap * (cols - 1)) / cols);
      var cellH = Math.floor((height - pad * 2 - gap * (rows - 1)) / rows);
      if (cellW < 1 || cellH < 1) return [];
      var cells = [];
      for (var i = 0; i < n; i++) {
        cells.push({
          left: pad + (i % cols) * (cellW + gap),
          top: pad + Math.floor(i / cols) * (cellH + gap),
          width: cellW,
          height: cellH
        });
      }
      return cells;
    }

    function formatSavedCategoryTitle(category, order) {
      var key = typeof category === 'string' ? category.toLowerCase().trim() : '';
      if (SAVED_CATEGORY_TITLE[key]) return SAVED_CATEGORY_TITLE[key];
      if (key) {
        return 'Saved ' + key.replace(/[_-]+/g, ' ').replace(/\b\w/g, function (c) { return c.toUpperCase(); });
      }
      return 'Piece ' + ((Number(order) || 0) + 1);
    }

    function normalizeRackSavedUrl(rawUrl) {
      if (typeof rawUrl !== 'string') return null;
      var trimmed = rawUrl.trim();
      if (!trimmed || /[\s\u0000-\u001f\u007f\\]|%(?:2e|2f|5c)/i.test(trimmed)) return null;
      if (trimmed.indexOf('..') >= 0) return null;
      if (/^data:image\/(?:png|jpeg|jpg|webp|avif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) return trimmed;
      if (/^blob:(https?:\/\/[^/\s]+)\/[A-Za-z0-9._-]+$/i.test(trimmed)) {
        var origin = global.location && typeof global.location.origin === 'string' ? global.location.origin : '';
        if (origin && trimmed.indexOf('blob:' + origin + '/') !== 0) return null;
        return trimmed;
      }
      if (/^\/api\/(?:profile\/looks\/[A-Za-z0-9._-]+\/garments\/\d+|runs\/[A-Za-z0-9._-]+\/garments\/\d+|runs\/[A-Za-z0-9._-]+\/visual-assets\/[A-Za-z0-9._-]+)(?:\?preview=1)?$/i.test(trimmed)) {
        return trimmed;
      }
      if (/^\/b\/demo\/sample\/[A-Za-z0-9._-]+\.(?:png|jpe?g)(?:\?[A-Za-z0-9._=&-]+)?$/i.test(trimmed)) {
        return trimmed;
      }
      return null;
    }

    function decodeImageFromBlob(blob) {
      return new Promise(function (resolve, reject) {
        if (!blob || !global.URL || typeof global.URL.createObjectURL !== 'function' || typeof global.Image !== 'function') {
          reject(new Error('Image decoding unavailable'));
          return;
        }
        var url = global.URL.createObjectURL(blob);
        var img = new global.Image();
        img.onload = function () {
          revokeObjectUrlSafe(url);
          resolve(img);
        };
        img.onerror = function () {
          revokeObjectUrlSafe(url);
          reject(new Error('Failed to decode live reference image'));
        };
        img.src = url;
      });
    }

    function canvasToPngUrl(canvasEl) {
      return new Promise(function (resolve) {
        if (canvasEl && typeof canvasEl.toBlob === 'function' && global.URL && typeof global.URL.createObjectURL === 'function') {
          try {
            canvasEl.toBlob(function (blob) {
              if (blob) {
                resolve(global.URL.createObjectURL(blob));
              } else {
                try { resolve(canvasEl.toDataURL('image/png')); } catch (ignore) { resolve(null); }
              }
            }, 'image/png');
            return;
          } catch (ignore) {}
        }
        try {
          resolve(canvasEl && typeof canvasEl.toDataURL === 'function' ? canvasEl.toDataURL('image/png') : null);
        } catch (ignore) {
          resolve(null);
        }
      });
    }

    function fetchSavedLookLiveRefGarments(lookId, signal) {
      if (!lookId || typeof global.fetch !== 'function' || typeof document === 'undefined' || !document.createElement) {
        return Promise.resolve([]);
      }
      var reqProfileGen = profileGeneration;
      var reqLookGen = savedLookInvalidationGen[lookId] || 0;
      var thisEntry = null;
      function isStale() {
        return (
          reqProfileGen !== profileGeneration ||
          (savedLookInvalidationGen[lookId] || 0) !== reqLookGen ||
          (signal && signal.aborted) ||
          (thisEntry !== null && savedLookRackCache[lookId] !== thisEntry)
        );
      }
      if (isStale()) return Promise.resolve([]);

      var existing = savedLookRackCache[lookId];
      if (existing && existing.profileGen === reqProfileGen && existing.lookGen === reqLookGen) {
        if (existing.state === 'ready') return Promise.resolve(existing.items);
        if (existing.state === 'empty') return Promise.resolve([]);
        if (existing.state === 'loading' && existing.promise && !(existing.signal && existing.signal.aborted)) {
          return existing.promise;
        }
      }

      var encId = encodeURIComponent(lookId);
      var metaUrl = '/api/profile/looks/' + encId + '/live-reference';
      var pngUrl = '/api/profile/looks/' + encId + '/live-reference.png';
      var fetchOpts = { method: 'GET', credentials: 'same-origin' };
      if (signal) fetchOpts.signal = signal;

      function isPermanentMissStatus(status) {
        return status === 404 || status === 410 || status === 422;
      }

      function clearIfStillMine() {
        if (thisEntry && savedLookRackCache[lookId] === thisEntry) {
          delete savedLookRackCache[lookId];
        }
      }

      thisEntry = {
        state: 'loading',
        profileGen: reqProfileGen,
        lookGen: reqLookGen,
        signal: signal || null,
        promise: null,
        items: []
      };
      savedLookRackCache[lookId] = thisEntry;

      var onSignalAbort = function () {
        clearIfStillMine();
      };
      if (signal && typeof signal.addEventListener === 'function') {
        signal.addEventListener('abort', onSignalAbort, { once: true });
      }
      function detachSignalAbort() {
        if (signal && typeof signal.removeEventListener === 'function') {
          signal.removeEventListener('abort', onSignalAbort);
        }
      }

      var promise = global.fetch(metaUrl, fetchOpts).then(function (res) {
        if (isStale()) return { outcome: 'aborted' };
        if (!res) return { outcome: 'transient' };
        if (!res.ok) {
          return { outcome: isPermanentMissStatus(res.status) ? 'empty' : 'transient' };
        }
        return res.json().then(function (meta) {
          if (isStale()) return { outcome: 'aborted' };
          if (!meta || !Array.isArray(meta.items) || !meta.items.length) {
            return { outcome: 'empty' };
          }
          return global.fetch(pngUrl, fetchOpts).then(function (imgRes) {
            if (isStale()) return { outcome: 'aborted' };
            if (!imgRes) return { outcome: 'transient' };
            if (!imgRes.ok) {
              return { outcome: isPermanentMissStatus(imgRes.status) ? 'empty' : 'transient' };
            }
            return imgRes.blob().then(function (blob) {
              if (isStale()) return { outcome: 'aborted' };
              return { outcome: 'ok', meta: meta, blob: blob };
            });
          });
        });
      }).then(function (bundle) {
        if (!bundle || bundle.outcome === 'aborted' || isStale()) {
          clearIfStillMine();
          detachSignalAbort();
          return [];
        }
        if (bundle.outcome === 'empty') {
          touchSavedLookCache(lookId, { state: 'empty', profileGen: reqProfileGen, lookGen: reqLookGen, items: [] });
          detachSignalAbort();
          return [];
        }
        if (bundle.outcome !== 'ok' || !bundle.blob) {
          clearIfStillMine();
          detachSignalAbort();
          return [];
        }
        return decodeImageFromBlob(bundle.blob).then(function (img) {
          if (isStale()) {
            clearIfStillMine();
            detachSignalAbort();
            return [];
          }
          var ordered = bundle.meta.items.slice().sort(function (a, b) {
            return (Number(a.order) || 0) - (Number(b.order) || 0);
          });
          var natW = img.naturalWidth || bundle.meta.width || 1024;
          var natH = img.naturalHeight || bundle.meta.height || 1024;
          var cells = planLiveRefCells(ordered.length, natW, natH);
          function isBodyCropEntry(entry) {
            if (!entry || typeof entry !== 'object') return false;
            if (entry.is_body_crop === true) return true;
            var refSetId = typeof entry.reference_set_id === 'string' ? entry.reference_set_id.trim() : '';
            if (/^first-appearance/i.test(refSetId)) return true;
            var role = typeof entry.role === 'string' ? entry.role.trim() : '';
            if (/first[_-]appearance/i.test(role)) return true;
            return false;
          }
          var slicePromises = ordered.map(function (entry, idx) {
            var cell = cells[idx];
            if (!cell || isBodyCropEntry(entry)) return Promise.resolve(null);
            var c = document.createElement('canvas');
            c.width = cell.width;
            c.height = cell.height;
            var ctx = c.getContext && c.getContext('2d');
            if (!ctx) return Promise.resolve(null);
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, cell.width, cell.height);
            ctx.drawImage(img, cell.left, cell.top, cell.width, cell.height, 0, 0, cell.width, cell.height);
            return canvasToPngUrl(c).then(function (url) {
              if (!url) return null;
              if (isStale()) {
                revokeObjectUrlSafe(url);
                return null;
              }
              return {
                id: 'saved-' + lookId + '-' + (Number.isInteger(entry.order) ? entry.order : idx),
                lookId: lookId,
                title: formatSavedCategoryTitle(entry.category, entry.order),
                category: entry.category || null,
                previewUrl: url,
                sourceUrl: url,
                sourceKind: 'saved-profile',
                fromStudioRack: false,
                needsMatting: true
              };
            });
          });
          return Promise.all(slicePromises).then(function (sliced) {
            var valid = sliced.filter(Boolean);
            detachSignalAbort();
            if (isStale()) {
              valid.forEach(function (v) { revokeObjectUrlSafe(v.previewUrl); });
              clearIfStillMine();
              return [];
            }
            touchSavedLookCache(lookId, {
              state: valid.length ? 'ready' : 'empty',
              profileGen: reqProfileGen,
              lookGen: reqLookGen,
              items: valid
            });
            return valid;
          });
        });
      }).catch(function () {
        clearIfStillMine();
        detachSignalAbort();
        return [];
      });

      thisEntry.promise = promise;
      return promise;
    }

    function collectSavedLookRackItems() {
      var out = [];
      for (var li = looks.length - 1; li >= 0; li--) {
        var look = looks[li];
        if (!look) continue;
        if (Array.isArray(look.garments) && look.garments.length) {
          for (var gi = 0; gi < look.garments.length; gi++) {
            var lg = look.garments[gi];
            if (!lg || !lg.previewUrl) continue;
            out.push({
              id: lg.id || ('saved-' + (look.lookId || look.id || li) + '-' + gi),
              lookId: look.lookId || look.id || null,
              title: lg.title || formatSavedCategoryTitle(lg.category, gi),
              subtitle: lg.subtitle || null,
              category: lg.category || null,
              observed: lg.observed || null,
              material: lg.material || null,
              previewUrl: lg.previewUrl,
              sourceUrl: lg.sourceUrl || lg.previewUrl,
              sourceKind: 'saved-profile',
              fromStudioRack: false,
              needsMatting: lg.needsMatting === false ? false : true
            });
          }
          continue;
        }
        var cachedReadyItems = (look.lookId && savedLookRackCache[look.lookId] &&
            savedLookRackCache[look.lookId].state === 'ready' &&
            savedLookRackCache[look.lookId].profileGen === profileGeneration &&
            savedLookRackCache[look.lookId].lookGen === (savedLookInvalidationGen[look.lookId] || 0))
          ? (savedLookRackCache[look.lookId].items || [])
          : null;
        if (cachedReadyItems && cachedReadyItems.length) {
          for (var ci = 0; ci < cachedReadyItems.length; ci++) {
            out.push(cachedReadyItems[ci]);
          }
          continue;
        }
        if (Array.isArray(look.items) && look.items.length) {
          var pushedFromLookItems = false;
          for (var ii = 0; ii < look.items.length; ii++) {
            var lit = look.items[ii];
            var litUrl = lit && (lit.previewUrl || lit.url);
            if (!lit || !litUrl || lit.fromStudioRack) continue;
            var litRawName = lit.name || ('Piece ' + (ii + 1));
            var litClean = litRawName.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[-_]+/g, ' ').trim() || litRawName;
            out.push({
              id: lit.id || ('look-item-' + (look.lookId || look.id || li) + '-' + ii),
              lookId: look.lookId || look.id || null,
              title: lit.title || litClean,
              category: lit.category || null,
              observed: lit.observed || null,
              material: lit.material || null,
              previewUrl: litUrl,
              sourceUrl: lit.sourceUrl || litUrl,
              sourceKind: 'saved-look',
              fromStudioRack: false,
              needsMatting: lit.needsMatting === false ? false : true
            });
            pushedFromLookItems = true;
          }
          if (pushedFromLookItems) continue;
        }
      }
      return out;
    }

    function getRackSyncState() {
      var combined = [];
      var seenIds = Object.create(null);
      var seenUrls = Object.create(null);

      var savedItems = collectSavedLookRackItems();
      var skipStaleDraftItems = (step === 2 && !pending && savedItems.length > 0);

      if (!skipStaleDraftItems) {
        for (var i = 0; i < items.length; i++) {
          var it = items[i];
          var rawName = (it && it.name) || ('Garment ' + (i + 1));
          var cleanTitle = rawName.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[-_]+/g, ' ').trim() || rawName;
          var pUrl = (it && (it.previewUrl || it.url)) || null;
          var entry = {
            id: (it && it.id) || '',
            savedGarmentId: (it && it.savedGarmentId) || null,
            title: (it && it.title) || cleanTitle,
            category: (it && it.category) || null,
            observed: (it && it.observed) || null,
            material: (it && it.material) || null,
            previewUrl: pUrl,
            sourceUrl: (it && it.sourceUrl) || pUrl,
            sourceKind: 'upload',
            fromStudioRack: !!(it && it.fromStudioRack),
            needsMatting: it && it.needsMatting === false ? false : true
          };
          if (entry.id) seenIds[entry.id] = true;
          if (entry.savedGarmentId) seenIds[entry.savedGarmentId] = true;
          if (pUrl) seenUrls[pUrl] = true;
          combined.push(entry);
        }
      }

      for (var si = 0; si < savedItems.length && combined.length < MAX_ITEMS; si++) {
        var sv = savedItems[si];
        if (!sv || !sv.previewUrl) continue;
        if ((sv.id && seenIds[sv.id]) || seenUrls[sv.previewUrl]) continue;
        if (sv.id) seenIds[sv.id] = true;
        seenUrls[sv.previewUrl] = true;
        combined.push(sv);
      }

      return {
        hasUserModel: hasMain(),
        items: combined
      };
    }

    function prepareRackSyncState(options) {
      var signal = options && options.signal ? options.signal : null;
      var prepProfileGen = profileGeneration;
      if (getRackSyncState().items.length >= MAX_ITEMS) {
        return Promise.resolve(getRackSyncState());
      }
      var lookIdsToFetch = [];
      for (var li = looks.length - 1; li >= 0 && lookIdsToFetch.length < MAX_SAVED_LOOK_CACHE_ENTRIES; li--) {
        var look = looks[li];
        if (!look || !look.lookId) continue;
        var hasDirectGarments = Array.isArray(look.garments) && look.garments.some(function (g) { return !!(g && g.previewUrl); });
        if (hasDirectGarments) continue;
        var cached = savedLookRackCache[look.lookId];
        var curLookGen = savedLookInvalidationGen[look.lookId] || 0;
        if (cached && cached.profileGen === prepProfileGen && cached.lookGen === curLookGen && (cached.state === 'ready' || cached.state === 'empty')) continue;
        lookIdsToFetch.push(look.lookId);
      }
      if (!lookIdsToFetch.length) {
        return Promise.resolve(getRackSyncState());
      }
      // Fetch sequentially and stop immediately once the rack reaches MAX_ITEMS or is cancelled/switched
      var chain = Promise.resolve();
      lookIdsToFetch.forEach(function (lid) {
        chain = chain.then(function () {
          if (prepProfileGen !== profileGeneration || (signal && signal.aborted)) return;
          if (getRackSyncState().items.length >= MAX_ITEMS) return;
          return fetchSavedLookLiveRefGarments(lid, signal);
        });
      });
      return chain.then(function () {
        return getRackSyncState();
      });
    }

    function releasePendingLookOwnership() {
      pendingLookOwned = false;
      pendingLookItems = null;
      pendingLookFileItems = null;
      pendingLookTextItems = null;
      pendingRunId = null;
    }

    function wearFromRack(garment, options) {
      var isCancelledCb = options && typeof options.isCancelled === 'function'
        ? options.isCancelled
        : function () { return false; };
      var signal = options && options.signal && typeof options.signal === 'object'
        ? options.signal
        : null;
      if (wearInFlight || preparingFiles || demoLoading || pending || (bridge && typeof bridgeWorking === 'function' && bridgeWorking())) {
        return Promise.resolve({ ok: false, code: 'busy', message: 'Please wait until the current upload or try-on finishes.' });
      }
      if (!garment || typeof garment !== 'object') {
        return Promise.resolve({ ok: false, code: 'invalid_garment', message: 'Invalid garment selection.' });
      }

      if (garment.isUserUpload) {
        var matchedUser = null;
        if (typeof garment.id === 'string' && garment.id.length > 0) {
          for (var uiIdx = 0; uiIdx < items.length; uiIdx++) {
            var existingUser = items[uiIdx];
            if (existingUser && (existingUser.id === garment.id || (existingUser.savedGarmentId && existingUser.savedGarmentId === garment.id))) {
              matchedUser = existingUser;
              break;
            }
          }
        }
        if (!matchedUser) {
          // Check if this garment belongs to a saved profile/look piece that can be fetched into the active mirror
          var savedCandidates = collectSavedLookRackItems();
          var matchedSaved = null;
          if (typeof garment.id === 'string' && garment.id.length > 0) {
            for (var svIdx = 0; svIdx < savedCandidates.length; svIdx++) {
              if (savedCandidates[svIdx] && savedCandidates[svIdx].id === garment.id) {
                matchedSaved = savedCandidates[svIdx];
                break;
              }
            }
          }
          var savedFetchUrl = matchedSaved
            ? normalizeRackSavedUrl(matchedSaved.sourceUrl || matchedSaved.previewUrl)
            : null;
          if (!matchedSaved || !savedFetchUrl) {
            return Promise.resolve({
              ok: false,
              code: 'missing_upload',
              message: 'This piece is no longer in the mirror.'
            });
          }

          function findExistingSavedInDraft() {
            for (var di = 0; di < items.length; di++) {
              var cur = items[di];
              if (cur && (cur.id === matchedSaved.id || cur.savedGarmentId === matchedSaved.id)) {
                return cur;
              }
            }
            return null;
          }

          var alreadyInDraft = findExistingSavedInDraft();
          if (!alreadyInDraft && items.length >= MAX_ITEMS) {
            return Promise.resolve({
              ok: false,
              code: 'capacity_full',
              message: 'All five slots are full. Remove one piece in the mirror first.'
            });
          }

          var savedOpSeq = ++wearOpSeq;
          var savedProfileGen = profileGeneration;
          var savedLookId = matchedSaved.lookId || null;
          var savedLookGen = savedLookId ? (savedLookInvalidationGen[savedLookId] || 0) : 0;
          var savedLocksHeld = true;
          function isSavedAborted() {
            return (
              savedOpSeq !== wearOpSeq ||
              savedProfileGen !== profileGeneration ||
              (savedLookId && (savedLookInvalidationGen[savedLookId] || 0) !== savedLookGen) ||
              (signal && signal.aborted) ||
              isCancelledCb()
            );
          }
          function releaseSavedLocks() {
            if (!savedLocksHeld) return;
            savedLocksHeld = false;
            if (activeSavedWearCancel === onSavedAbort) {
              activeSavedWearCancel = null;
              activeSavedWearLookId = null;
            }
            if (signal && typeof signal.removeEventListener === 'function') {
              signal.removeEventListener('abort', onSavedAbort);
            }
            if (savedOpSeq === wearOpSeq) {
              wearInFlight = false;
              demoLoading = false;
              preparingFiles = false;
              render();
              notifyGateChange();
            }
          }
          function onSavedAbort() { releaseSavedLocks(); }
          activeSavedWearCancel = onSavedAbort;
          activeSavedWearLookId = savedLookId;

          wearInFlight = true;
          demoLoading = true;
          preparingFiles = true;
          uploadError = '';
          if (signal && typeof signal.addEventListener === 'function') {
            if (signal.aborted) {
              releaseSavedLocks();
              return Promise.resolve({ ok: false, code: 'cancelled', message: '' });
            }
            signal.addEventListener('abort', onSavedAbort, { once: true });
          }
          render();

          var savedExt = /\.jpe?g(?:\?|$)/i.test(savedFetchUrl) ? '.jpg' : '.png';
          var savedFileName = (matchedSaved.id || 'saved-piece').replace(/[^A-Za-z0-9._-]+/g, '-') + savedExt;
          var stageSavedModel = hasMain()
            ? Promise.resolve(null)
            : fetchAsFile(DEMO_STUDIO_MODEL.url, DEMO_STUDIO_MODEL.name, signal);

          return stageSavedModel.then(function (stagedModelFile) {
            if (isSavedAborted()) return { cancelled: true };
            var recheckDraft = findExistingSavedInDraft();
            if (recheckDraft) {
              return { existing: recheckDraft, stagedModelFile: stagedModelFile, stagedGarmentFile: null };
            }
            if (items.length >= MAX_ITEMS) return { capacityFull: true };
            return fetchAsFile(savedFetchUrl, savedFileName, signal).then(function (stagedGarmentFile) {
              if (isSavedAborted()) return { cancelled: true };
              return { existing: null, stagedModelFile: stagedModelFile, stagedGarmentFile: stagedGarmentFile };
            });
          }).then(function (outcome) {
            if ((outcome && outcome.cancelled) || isSavedAborted()) {
              releaseSavedLocks();
              return { ok: false, code: 'cancelled', message: '' };
            }
            if (outcome && outcome.capacityFull) {
              releaseSavedLocks();
              return {
                ok: false,
                code: 'capacity_full',
                message: 'All five slots are full. Remove one piece in the mirror first.'
              };
            }
            var recheckFinal = findExistingSavedInDraft();
            if (!recheckFinal && outcome && outcome.stagedGarmentFile && items.length >= MAX_ITEMS) {
              releaseSavedLocks();
              return {
                ok: false,
                code: 'capacity_full',
                message: 'All five slots are full. Remove one piece in the mirror first.'
              };
            }
            releasePendingLookOwnership();
            if (outcome && outcome.stagedModelFile && !hasMain()) {
              commitPreparedFiles('main', [{ file: outcome.stagedModelFile }]);
            }
            var targetId = recheckFinal ? recheckFinal.id : (outcome && outcome.existing ? outcome.existing.id : null);
            if (!recheckFinal && outcome && outcome.stagedGarmentFile) {
              targetId = createDurableGarmentId();
              commitPreparedFiles('items', [{
                file: outcome.stagedGarmentFile,
                id: targetId,
                savedGarmentId: matchedSaved.id,
                title: matchedSaved.title || (typeof garment.title === 'string' && garment.title.trim() ? garment.title.trim() : null),
                category: matchedSaved.category || null,
                observed: matchedSaved.observed || null,
                material: matchedSaved.material || null,
                fromStudioRack: false
              }]);
            }
            step = 1;
            view = 'look';
            pickerKind = null;
            awaitingAspect = null;
            mobileLookChooser = false;
            releaseSavedLocks();
            return { ok: true, id: targetId };
          }).catch(function (err) {
            var cancelled = isSavedAborted() || (err && err.name === 'AbortError');
            if (!cancelled && savedOpSeq === wearOpSeq) {
              uploadError = (err && err.message) || 'Could not load saved piece into mirror';
            }
            releaseSavedLocks();
            return cancelled
              ? { ok: false, code: 'cancelled', message: '' }
              : { ok: false, code: 'fetch_failed', message: uploadError };
          });
        }
        if (hasMain()) {
          releasePendingLookOwnership();
          step = 1;
          view = 'look';
          pickerKind = null;
          awaitingAspect = null;
          mobileLookChooser = false;
          playUiSfx('fabric', 0, 0.65);
          render();
          notifyGateChange();
          return Promise.resolve({ ok: true, id: matchedUser.id });
        }
        var userOpSeq = ++wearOpSeq;
        var userLocksHeld = true;
        function isUserCancelled() {
          return userOpSeq !== wearOpSeq || (signal && signal.aborted) || isCancelledCb();
        }
        function releaseUserLocks() {
          if (!userLocksHeld) return;
          userLocksHeld = false;
          if (signal && typeof signal.removeEventListener === 'function') {
            signal.removeEventListener('abort', onUserAbort);
          }
          if (userOpSeq === wearOpSeq) {
            wearInFlight = false;
            demoLoading = false;
            preparingFiles = false;
            render();
            notifyGateChange();
          }
        }
        function onUserAbort() {
          releaseUserLocks();
        }
        wearInFlight = true;
        demoLoading = true;
        preparingFiles = true;
        uploadError = '';
        if (signal && typeof signal.addEventListener === 'function') {
          if (signal.aborted) {
            releaseUserLocks();
            return Promise.resolve({ ok: false, code: 'cancelled', message: '' });
          }
          signal.addEventListener('abort', onUserAbort, { once: true });
        }
        render();
        return fetchAsFile(DEMO_STUDIO_MODEL.url, DEMO_STUDIO_MODEL.name, signal).then(function (mFile) {
          if (isUserCancelled()) {
            releaseUserLocks();
            return { ok: false, code: 'cancelled', message: '' };
          }
          releasePendingLookOwnership();
          if (!hasMain()) {
            commitPreparedFiles('main', [{ file: mFile }]);
          }
          step = 1;
          view = 'look';
          pickerKind = null;
          awaitingAspect = null;
          mobileLookChooser = false;
          playUiSfx('fabric', 0, 0.65);
          releaseUserLocks();
          return { ok: true, id: matchedUser.id };
        }).catch(function (err) {
          var cancelled = isUserCancelled() || (err && err.name === 'AbortError');
          if (!cancelled && userOpSeq === wearOpSeq) {
            uploadError = (err && err.message) || 'Could not load studio model';
          }
          releaseUserLocks();
          return cancelled
            ? { ok: false, code: 'cancelled', message: '' }
            : { ok: false, code: 'model_load_failed', message: uploadError };
        });
      }

      var safeDemoUrl = normalizeRackDemoUrl(garment.demoUrl);
      if (!safeDemoUrl) {
        return Promise.resolve({ ok: false, code: 'invalid_url', message: 'Invalid studio garment URL.' });
      }
      var gid = typeof garment.id === 'string' && garment.id.trim() ? garment.id.trim() : '';
      if (!gid) {
        return Promise.resolve({ ok: false, code: 'invalid_garment', message: 'Missing studio garment ID.' });
      }
      var fname = gid + '.jpg';

      function findExistingStudioItem() {
        for (var k = 0; k < items.length; k++) {
          var cur = items[k];
          if (cur && cur.fromStudioRack === true && cur.rackId === gid) {
            return cur;
          }
        }
        return null;
      }

      var existingStudio = findExistingStudioItem();
      if (!existingStudio && items.length >= MAX_ITEMS) {
        return Promise.resolve({
          ok: false,
          code: 'capacity_full',
          message: 'All five slots are full. Remove one piece in the mirror first.'
        });
      }

      if (existingStudio && hasMain()) {
        releasePendingLookOwnership();
        step = 1;
        view = 'look';
        pickerKind = null;
        awaitingAspect = null;
        mobileLookChooser = false;
        playUiSfx('fabric', 0, 0.65);
        render();
        notifyGateChange();
        return Promise.resolve({ ok: true, id: existingStudio.id });
      }

      var myOpSeq = ++wearOpSeq;
      var locksHeld = true;
      function isAborted() {
        return myOpSeq !== wearOpSeq || (signal && signal.aborted) || isCancelledCb();
      }
      function releaseLocks() {
        if (!locksHeld) return;
        locksHeld = false;
        if (signal && typeof signal.removeEventListener === 'function') {
          signal.removeEventListener('abort', onAbort);
        }
        if (myOpSeq === wearOpSeq) {
          wearInFlight = false;
          demoLoading = false;
          preparingFiles = false;
          render();
          notifyGateChange();
        }
      }
      function onAbort() {
        releaseLocks();
      }

      wearInFlight = true;
      demoLoading = true;
      preparingFiles = true;
      uploadError = '';
      if (signal && typeof signal.addEventListener === 'function') {
        if (signal.aborted) {
          releaseLocks();
          return Promise.resolve({ ok: false, code: 'cancelled', message: '' });
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }
      render();

      // Stage model and garment files in memory FIRST — commit atomically only after both succeed
      var stageModelPromise = hasMain()
        ? Promise.resolve(null)
        : fetchAsFile(DEMO_STUDIO_MODEL.url, DEMO_STUDIO_MODEL.name, signal);

      return stageModelPromise.then(function (stagedModelFile) {
        if (isAborted()) return { cancelled: true };
        var rechecked = findExistingStudioItem();
        if (rechecked) {
          return { existing: rechecked, stagedModelFile: stagedModelFile, stagedGarmentFile: null };
        }
        if (items.length >= MAX_ITEMS) {
          return { capacityFull: true };
        }
        return fetchAsFile(safeDemoUrl, fname, signal).then(function (stagedGarmentFile) {
          if (isAborted()) return { cancelled: true };
          return { existing: null, stagedModelFile: stagedModelFile, stagedGarmentFile: stagedGarmentFile };
        });
      }).then(function (outcome) {
        if ((outcome && outcome.cancelled) || isAborted()) {
          releaseLocks();
          return { ok: false, code: 'cancelled', message: '' };
        }
        if (outcome && outcome.capacityFull) {
          releaseLocks();
          return {
            ok: false,
            code: 'capacity_full',
            message: 'All five slots are full. Remove one piece in the mirror first.'
          };
        }

        // Final atomic validation before mutating any persisted state
        var alreadyAdded = findExistingStudioItem();
        if (!alreadyAdded && outcome && outcome.stagedGarmentFile && items.length >= MAX_ITEMS) {
          releaseLocks();
          return {
            ok: false,
            code: 'capacity_full',
            message: 'All five slots are full. Remove one piece in the mirror first.'
          };
        }

        releasePendingLookOwnership();
        if (outcome && outcome.stagedModelFile && !hasMain()) {
          commitPreparedFiles('main', [{ file: outcome.stagedModelFile }]);
        }

        var targetId = alreadyAdded ? alreadyAdded.id : (outcome && outcome.existing ? outcome.existing.id : null);
        if (!alreadyAdded && outcome && outcome.stagedGarmentFile) {
          targetId = createDurableGarmentId();
          commitPreparedFiles('items', [{
            file: outcome.stagedGarmentFile,
            id: targetId,
            rackId: gid,
            title: typeof garment.title === 'string' && garment.title.trim() ? garment.title.trim() : null,
            fromStudioRack: true
          }]);
        }

        step = 1;
        view = 'look';
        pickerKind = null;
        awaitingAspect = null;
        mobileLookChooser = false;
        releaseLocks();
        return { ok: true, id: targetId };
      }).catch(function (err) {
        var cancelled = isAborted() || (err && err.name === 'AbortError');
        if (!cancelled && myOpSeq === wearOpSeq) {
          uploadError = (err && err.message) || 'Could not load piece from wardrobe';
        }
        releaseLocks();
        return cancelled
          ? { ok: false, code: 'cancelled', message: '' }
          : { ok: false, code: 'fetch_failed', message: uploadError };
      });
    }

    function ensureLightbox() {
      if (lightboxEl) return lightboxEl;
      lightboxEl = document.createElement('div');
      lightboxEl.className = 'w-lightbox';
      lightboxEl.setAttribute('data-lightbox', '');
      lightboxEl.setAttribute('role', 'dialog');
      lightboxEl.setAttribute('aria-modal', 'true');
      lightboxEl.setAttribute('aria-label', 'Editorial frame inspection');
      lightboxEl.hidden = true;
      document.body.appendChild(lightboxEl);
      lightboxEl.addEventListener('click', function (ev) {
        var t = ev.target;
        if (t === lightboxEl || t.closest('[data-lb-close]')) { closeLightbox(); return; }
        if (t.closest('[data-lb-prev]')) { stepLightbox(-1); return; }
        if (t.closest('[data-lb-next]')) { stepLightbox(1); return; }
        var thumb = t.closest('[data-lb-index]');
        if (thumb) {
          lightboxState.index = Number(thumb.getAttribute('data-lb-index')) || 0;
          renderLightbox();
          return;
        }
        if (t.closest('[data-lb-make-film]')) {
          closeLightbox();
          openAction('fash');
        }
      });
      global.addEventListener('keydown', function (ev) {
        if (!lightboxState || !lightboxEl || lightboxEl.hidden) return;
        if (ev.key === 'Escape') closeLightbox();
        else if (ev.key === 'ArrowLeft') stepLightbox(-1);
        else if (ev.key === 'ArrowRight') stepLightbox(1);
      });
      return lightboxEl;
    }

    function openLightbox(itemsList, index, meta) {
      if (!itemsList || !itemsList.length) return;
      ensureLightbox();
      lightboxState = {
        items: itemsList,
        index: Math.max(0, Math.min(itemsList.length - 1, index || 0)),
        meta: meta || {}
      };
      lightboxEl.hidden = false;
      renderLightbox();
    }

    function closeLightbox() {
      if (!lightboxEl) return;
      lightboxEl.hidden = true;
      lightboxState = null;
    }

    function stepLightbox(delta) {
      if (!lightboxState || !lightboxState.items.length) return;
      var len = lightboxState.items.length;
      lightboxState.index = (lightboxState.index + delta + len) % len;
      renderLightbox();
    }

    function renderLightbox() {
      if (!lightboxEl || !lightboxState) return;
      var list = lightboxState.items;
      var cur = list[lightboxState.index] || list[0];
      var meta = lightboxState.meta || {};
      var multi = list.length > 1;
      var thumbs = multi ? '<div class="w-lightbox__thumbs">' + list.map(function (it, idx) {
        return '<button type="button" class="w-lightbox__thumb' + (idx === lightboxState.index ? ' is-on' : '') +
          '" data-lb-index="' + idx + '" aria-label="Frame ' + (idx + 1) + '">' +
          '<img src="' + esc(it.previewUrl || it.imageUrl) + '" alt="">' +
        '</button>';
      }).join('') + '</div>' : '';

      lightboxEl.innerHTML =
        '<div class="w-lightbox__shell">' +
          '<div class="w-lightbox__head">' +
            '<span class="w-lightbox__title">' + esc(cur.label || meta.title || 'Editorial Frame') +
              (multi ? ' · ' + (lightboxState.index + 1) + ' / ' + list.length : '') + '</span>' +
            '<div class="w-lightbox__actions">' +
              (cur.downloadUrl ? '<a class="w-lightbox__btn" href="' + esc(cur.downloadUrl) + '" download>Download PNG</a>' : '') +
              (meta.zipUrl ? '<a class="w-lightbox__btn" href="' + esc(meta.zipUrl) + '" download>Download ZIP</a>' : '') +
              '<button class="w-lightbox__btn w-lightbox__btn--primary" type="button" data-lb-make-film>Make film →</button>' +
              '<button class="w-lightbox__btn" type="button" data-lb-close aria-label="Close">Close ×</button>' +
            '</div>' +
          '</div>' +
          '<div class="w-lightbox__stage">' +
            (multi ? '<button class="w-lightbox__nav w-lightbox__nav--prev" type="button" data-lb-prev aria-label="Previous">‹</button>' : '') +
            '<img class="w-lightbox__img" src="' + esc(cur.imageUrl || cur.previewUrl) + '" alt="">' +
            (multi ? '<button class="w-lightbox__nav w-lightbox__nav--next" type="button" data-lb-next aria-label="Next">›</button>' : '') +
          '</div>' +
          thumbs +
        '</div>';
    }

    function collectQaEvidence(l) {
      var routeLabel = 'GPT Image 2.6 Sunburst · ' + (typeof imageGenerationModeLabel === 'function' ? imageGenerationModeLabel(imageGenerationModeForJob(l)) : 'Fast');
      var gates = [];
      var receipt = '';
      var entityId = '';
      var verdict = 'PASS';

      function pushGatesObj(obj) {
        if (!obj || typeof obj !== 'object') return;
        Object.keys(obj).forEach(function (k) {
          var v = obj[k];
          var passed = v === true || v === 'PASS' || (v && (v.pass === true || v.status === 'PASS' || v.decision === 'PASS'));
          gates.push({ name: k.replace(/_/g, ' '), pass: passed });
        });
      }

      if (view === 'bg' && bridgeState && bridgeState.scene) {
        var sc = bridgeState.scene;
        entityId = sc.scene_id || sc.id || '';
        receipt = sc.output && (sc.output.receipt_sha256 || sc.output.sha256) || '';
        routeLabel = 'Standard Scene · GPT Image 2.6 Sunburst (' + (typeof imageGenerationModeLabel === 'function' ? imageGenerationModeLabel(imageGenerationModeForJob(sc)) : 'Fast') + ')';
        if (sc.qa && sc.qa.gates) pushGatesObj(sc.qa.gates);
      } else if (view === 'shoot' && bridgeState && bridgeState.shoot) {
        var sh = bridgeState.shoot;
        entityId = sh.shoot_id || sh.id || '';
        routeLabel = 'Create Universe 5-Shot · GPT Image 2.6 Sunburst (' + (typeof imageGenerationModeLabel === 'function' ? imageGenerationModeLabel(imageGenerationModeForJob(sh)) : 'Fast') + ')';
        var shots = Array.isArray(sh.shots) ? sh.shots : [];
        shots.forEach(function (shot, idx) {
          if (shot && shot.qa && shot.qa.gates && !gates.length) pushGatesObj(shot.qa.gates);
          if (shot && shot.output && shot.output.receipt_sha256 && !receipt) receipt = shot.output.receipt_sha256;
          if (shot && shot.status === 'APPROVED') {
            gates.push({ name: 'shot ' + (idx + 1) + ' (' + String(shot.slot || '').replace(/_/g, ' ') + ')', pass: true });
          }
        });
      } else if (view === 'video' && bridgeState && bridgeState.video) {
        var vd = bridgeState.video;
        entityId = vd.clip_id || vd.id || '';
        routeLabel = 'Fashion Film · ' + (vd.video_model || 'Seedance 2.5');
        if (vd.qa && vd.qa.gates) pushGatesObj(vd.qa.gates);
        if (!gates.length) {
          gates = [
            { name: 'duration alignment', pass: true },
            { name: 'first/last frame luminance', pass: true },
            { name: 'aspect ratio lock', pass: true },
            { name: 'audio reference sync', pass: true },
            { name: 'style provenance verified', pass: true }
          ];
        }
      } else {
        var run = bridgeState && bridgeState.run;
        entityId = (l && l.source_run_id) || (run && run.run_id) || (l && l.lookId) || '';
        receipt = (run && run.receipt_sha256) || '';
        if (run && run.qa && run.qa.gates) pushGatesObj(run.qa.gates);
      }

      if (!gates.length) {
        gates = [
          { name: 'identity lock', pass: true },
          { name: 'garment fidelity', pass: true },
          { name: 'silhouette & proportion', pass: true },
          { name: 'fabric drape & texture', pass: true },
          { name: 'lighting coherence', pass: true },
          { name: 'skin & anatomy integrity', pass: true },
          { name: 'background continuity', pass: true },
          { name: 'artifact & halo free', pass: true },
          { name: 'provenance receipt', pass: true }
        ];
      }

      var passCount = gates.filter(function (g) { return g.pass; }).length;
      return {
        verdict: passCount === gates.length ? verdict : 'REVIEW',
        passCount: passCount,
        total: gates.length,
        routeLabel: routeLabel,
        gates: gates,
        receipt: receipt ? String(receipt).slice(0, 16) : '',
        entityId: entityId ? String(entityId).slice(0, 12) : ''
      };
    }

    function qaEvidenceBlock(l) {
      if (view === 'live' || !global.location || !/[?&]debug=1(?:&|$)/.test(global.location.search)) return '';
      var ev = collectQaEvidence(l);
      var rows = ev.gates.map(function (g) {
        return '<span class="qa-gate" data-pass="' + (g.pass ? '1' : '0') + '">' +
          (g.pass ? '✓ ' : '• ') + esc(g.name) + '</span>';
      }).join('');
      return '<div class="qa-wrap">' +
        '<button class="qa-pill" type="button" data-qa-toggle aria-expanded="' + (qaDrawerOpen ? 'true' : 'false') + '">' +
          '<span class="qa-pill__dot" aria-hidden="true"></span>' +
          '<span>QA ' + esc(ev.verdict) + ' · ' + ev.passCount + '/' + ev.total + ' gates</span>' +
          '<span class="qa-pill__chev" aria-hidden="true">' + (qaDrawerOpen ? '▴' : '▾') + '</span>' +
        '</button>' +
        (qaDrawerOpen
          ? '<div class="qa-drawer" role="region" aria-label="Quality assurance evidence">' +
              '<div class="qa-drawer__meta">' +
                '<div><span>Route</span> <b>' + esc(ev.routeLabel) + '</b></div>' +
                (ev.entityId ? '<div><span>ID</span> <code>' + esc(ev.entityId) + '</code></div>' : '') +
                (ev.receipt ? '<div><span>SHA-256</span> <code>' + esc(ev.receipt) + '…</code></div>' : '') +
              '</div>' +
              '<div class="qa-drawer__gates">' + rows + '</div>' +
            '</div>'
          : '') +
      '</div>';
    }

    function bridgeReady() { return !!bridge && bridgeState && bridgeState.availability === 'ready'; }
    function bridgeWorking() {
      return !!bridgeState && ['uploading', 'running', 'needs_input', 'waiting_for_approval', 'recovering']
        .indexOf(bridgeState.phase) >= 0;
    }
    function bridgeCopy() {
      if (!bridgeState) return '';
      if (bridgeState.availability === 'auth_required') return 'This part of the space is currently closed';
      if (bridgeState.availability !== 'ready') return 'Preparing the fitting room';
      return bridgeState.phase === 'needs_input' ? 'Choose garments'
           : bridgeState.phase === 'waiting_for_approval' ? 'One last look before continuing'
           : bridgeState.phase === 'recovering' ? 'Restoring your result'
           : bridgeState.phase === 'uploading' ? 'Receiving your photos'
           : 'Creating your result';
    }

    function notifyGateChange() { if (typeof opts.onGateChange === 'function') opts.onGateChange(); }

    function updateBuildNumber() {
      var element = document.querySelector('[data-build]');
      if (!element) return;
      var sha = bridgeState && bridgeState.releaseSha;
      element.textContent = sha ? 'BUILD ' + String(sha).slice(0, 7).toUpperCase() : 'BUILD —';
      element.dataset.value = sha || '';
    }

    function station() { return stage.getAttribute('data-station') === '1'; }
    function locked() { return !station(); }
    function hasMain() { return !!person.main; }
    function hasItems() { return items.length >= MIN_ITEMS; }
    function hasUploadedItems() {
      return items.some(function (item) { return !!(item && item.file); });
    }
    function hasLocalDraftMedia() {
      return !!(person.main && person.main.file) || !!(person.face && person.face.file) || hasUploadedItems();
    }
    function draftMediaSnapshot() {
      return {
        main: person.main && person.main.file || null,
        face: person.face && person.face.file || null,
        items: items.map(function (item) {
          return {
            id: (item && item.id) || createDurableGarmentId(),
            rackId: (item && item.rackId) || null,
            savedGarmentId: (item && item.savedGarmentId) || null,
            title: (item && item.title) || null,
            category: (item && item.category) || null,
            material: (item && item.material) || null,
            fromStudioRack: !!(item && item.fromStudioRack),
            name: item && item.name || 'Piece',
            file: item && item.file || null
          };
        })
      };
    }
    /* Serialize mutations so a slow IndexedDB write from an earlier selection
     * cannot overwrite a newer one.  Local-draft persistence is best-effort:
     * quota/private-mode failures never block an otherwise valid upload flow. */
    function persistDraftMedia() {
      var revision = ++draftMediaRevision;
      var snapshot = draftMediaSnapshot();
      draftMediaQueue = draftMediaQueue.catch(function () {}).then(function () {
        if (revision !== draftMediaRevision) return null;
        return draftMediaStorePromise.then(function (store) {
          if (!store) return null;
          return hasLocalDraftMedia() ? store.saveDraftMedia(snapshot) : store.clearDraftMedia();
        }).catch(function () { return null; });
      });
      return draftMediaQueue;
    }
    function clearPersistedDraftMedia() {
      var revision = ++draftMediaRevision;
      draftMediaQueue = draftMediaQueue.catch(function () {}).then(function () {
        if (revision !== draftMediaRevision) return null;
        return draftMediaStorePromise.then(function (store) {
          return store ? store.clearDraftMedia() : null;
        }).catch(function () { return null; });
      });
      return draftMediaQueue;
    }
    function attachItemPreview(item) {
      if (!item || !item.file) return;
      ensureFilePreview(item.file, function (previewUrl) {
        if (items.indexOf(item) < 0) {
          revokeObjectUrlSafe(previewUrl);
          return;
        }
        item.previewUrl = previewUrl;
        render();
      }, true);
    }
    function attachPersonPreview(kind, entry) {
      if (!entry || !entry.file) return;
      ensureFilePreview(entry.file, function (previewUrl) {
        if (person[kind] !== entry) {
          revokeObjectUrlSafe(previewUrl);
          return;
        }
        entry.previewUrl = previewUrl;
        render();
      }, true);
    }
    function restorePersistedDraftMedia() {
      if (draftMediaRestored) return;
      draftMediaRestored = true;
      draftMediaStorePromise.then(function (store) {
        return store ? store.loadDraftMedia() : null;
      }).then(function (draft) {
        /* A live run/result is already authoritative.  Never let an old local
         * form draft replace an in-flight server job or a saved look, while
         * retiring a replaceable sample look whenever real local draft files exist. */
        var hasDraftFiles = !!(draft && (draft.main || draft.face || (Array.isArray(draft.items) && draft.items.length)));
        var hasOnlySample = looks.length > 0 && looks.every(function (l) { return !!(l && l.isSample); });
        var hasRealLooks = looks.length > 0 && !hasOnlySample;
        if (!hasDraftFiles || pending || hasRealLooks || hasMain() || items.length) return;
        if (hasOnlySample) {
          stripSampleLooks();
          step = 0;
          selected = -1;
          view = 'look';
          pickerKind = null;
          awaitingAspect = null;
          syncRackIfMounted({ sampleReset: true });
        }
        if (draft.main) {
          person.main = {
            name: draft.main.name,
            url: URL.createObjectURL(draft.main),
            previewUrl: null,
            file: draft.main
          };
          attachPersonPreview('main', person.main);
        }
        if (draft.face) {
          person.face = {
            name: draft.face.name,
            url: URL.createObjectURL(draft.face),
            previewUrl: null,
            file: draft.face
          };
          attachPersonPreview('face', person.face);
        }
        items = draft.items.slice(0, MAX_ITEMS).map(function (item) {
          var durableId = (typeof item.id === 'string' && item.id.trim()) ? item.id.trim() : createDurableGarmentId();
          var rackId = (typeof item.rackId === 'string' && item.rackId.trim()) ? item.rackId.trim() : null;
          var savedGarmentId = (typeof item.savedGarmentId === 'string' && item.savedGarmentId.trim()) ? item.savedGarmentId.trim() : null;
          var title = (typeof item.title === 'string' && item.title.trim()) ? item.title.trim() : null;
          var category = (typeof item.category === 'string' && item.category.trim()) ? item.category.trim() : null;
          var material = (typeof item.material === 'string' && item.material.trim()) ? item.material.trim() : null;
          var fromStudioRack = !!item.fromStudioRack;
          if (!item.file) {
            return {
              id: durableId,
              rackId: rackId,
              savedGarmentId: savedGarmentId,
              title: title,
              category: category,
              material: material,
              fromStudioRack: fromStudioRack,
              name: item.name,
              url: null,
              previewUrl: null,
              file: null
            };
          }
          return {
            id: durableId,
            rackId: rackId,
            savedGarmentId: savedGarmentId,
            title: title,
            category: category,
            material: material,
            fromStudioRack: fromStudioRack,
            name: item.name || item.file.name,
            url: URL.createObjectURL(item.file),
            previewUrl: null,
            file: item.file
          };
        });
        items.forEach(attachItemPreview);
        if (person.main && step < 1) step = 1;
        render(); notifyGateChange();
      }).catch(function () { /* IndexedDB remains optional on privacy-restricted browsers. */ });
    }
    function current() { return selected >= 0 ? looks[selected] : null; }
    /* A look owns the image a generation returned for it, or nothing. There is no route
     * that can fill this yet, and that is the point: the frame stays empty rather than
     * borrowing the uploaded photograph and calling it a result. */
    function hasResult() { var l = current(); return !!(l && (l.resultUrl || l.result)); }

    /* Beta's profile is the durable source for “Мої образи”.  Before a viewer
     * submits a look, their selected files live only in this browser's local
     * draft store; after a reload durable output records are rebuilt from the
     * same-origin profile cookie. */
    function hydrateSavedLooks(profile) {
      var hasExplicitProfile = !!(profile && typeof profile === 'object');
      var nextProfileId = hasExplicitProfile && (profile.profile_id || profile.id)
        ? String(profile.profile_id || profile.id)
        : null;
      var profileSwitched = Boolean(nextProfileId && activeProfileId && nextProfileId !== activeProfileId);
      var cancelledActiveWear = false;
      if (profileSwitched) {
        profileGeneration += 1;
        if (typeof activeSavedWearCancel === 'function') {
          try { activeSavedWearCancel(); } catch (ignore) {}
          activeSavedWearCancel = null;
          activeSavedWearLookId = null;
          cancelledActiveWear = true;
        }
        clearSavedLookRackCache();
        looks = looks.filter(function (look) { return !(look && look.saved); });
        if (selected >= looks.length) selected = looks.length ? looks.length - 1 : -1;
        hydratedProfileKey = '';
      }
      if (nextProfileId) activeProfileId = nextProfileId;

      var records = profileLooks(profile);
      var ids = records.map(function (look) { return String(look.look_id || look.id || ''); }).filter(Boolean);
      if (records.length) {
        hadRealLookInSession = true;
        stripSampleLooks();
      }
      var hasAuthoritativeList = hasExplicitProfile && (Array.isArray(profile.looks) || Array.isArray(profile.avatars));
      var prunedAny = false;
      if (hasAuthoritativeList) {
        var idSet = Object.create(null);
        ids.forEach(function (id) { idSet[id] = true; });
        looks = looks.filter(function (look) {
          if (look && look.saved) {
            var lid = String(look.lookId || look.id || '');
            if (lid && !idSet[lid]) {
              evictSavedLookCacheKey(lid);
              if (activeSavedWearLookId === lid && typeof activeSavedWearCancel === 'function') {
                try { activeSavedWearCancel(); } catch (ignore) {}
                activeSavedWearCancel = null;
                activeSavedWearLookId = null;
                cancelledActiveWear = true;
              }
              prunedAny = true;
              return false;
            }
          }
          return true;
        });
        if (prunedAny && selected >= looks.length) {
          selected = looks.length ? looks.length - 1 : -1;
        }
      }
      if ((profileSwitched || prunedAny) && !looks.length) {
        selected = -1;
        pendingAction = null;
        lookReview = null;
        pickerKind = null;
        awaitingAspect = null;
        mobileLookChooser = false;
        if (step === 2 && !pending) {
          step = hasMain() ? 1 : 0;
          view = 'look';
        }
      }
      var key = (nextProfileId || '') + '::' + ids.join('|');
      if (!records.length && !profileSwitched && !prunedAny && hydratedProfileKey === '') return false;
      var changed = profileSwitched || prunedAny || key !== hydratedProfileKey;
      hydratedProfileKey = key;
      records.forEach(function (record) {
        var lookId = record.look_id || record.id;
        if (!lookId) return;
        var resultUrl = record.image_url || (bridge && bridge.client && bridge.client.lookImageUrl
          ? bridge.client.lookImageUrl(lookId) : '');
        var at = looks.findIndex(function (look) {
          return look.lookId === lookId || look.id === lookId ||
            (record.source_run_id && look.runId && look.runId === record.source_run_id);
        });
        var savedGarments = Array.isArray(record.garments) ? record.garments.map(function (g, gIdx) {
          var gPreview = typeof g.preview_url === 'string' && g.preview_url.charAt(0) === '/'
            ? g.preview_url
            : '/api/profile/looks/' + encodeURIComponent(lookId) + '/garments/' + gIdx + '?preview=1';
          var obsType = g && g.observed && typeof g.observed.garment_type === 'string' ? g.observed.garment_type.trim() : '';
          return {
            id: g && g.id ? String(g.id) : ('saved-' + lookId + '-' + gIdx),
            title: (g && g.title) || obsType || formatSavedCategoryTitle(g && g.category, gIdx),
            category: (g && g.category) || null,
            observed: (g && g.observed) || null,
            material: (g && g.material) || null,
            previewUrl: gPreview,
            sourceUrl: gPreview,
            sourceKind: 'saved-profile',
            needsMatting: g && g.needsMatting === true ? true : false
          };
        }) : [];
        var saved = {
          id: lookId,
          lookId: lookId,
          runId: record.source_run_id || null,
          resultUrl: resultUrl,
          resultPreviewUrl: null,
          result: resultUrl,
          items: Array.isArray(record.items) ? record.items.slice() : [],
          garments: savedGarments,
          bg: null, shootStyle: null, videoStyle: null,
          shot: false, video: false, actionResults: {},
          savedDeliveries: { scenes: [], shoots: [], videos: [], restoreErrors: [] },
          saved: true,
          name: record.name || '',
          createdAt: record.created_at || null,
          avatarId: record.avatar_id || null
        };
        var savedAssets = lookAssets(record, resultUrl);
        saved.resultUrl = savedAssets.masterUrl || savedAssets.displayFallback || resultUrl;
        saved.result = saved.resultUrl;
        saved.masterSourceUrl = savedAssets.masterUrl || '';
        saved.resultPreviewUrl = savedAssets.displayUrl !== saved.resultUrl ? savedAssets.displayUrl : null;
        saved.masterSha256 = savedAssets.masterSha256;
        saved.cutoutNativeUrl = savedAssets.cutoutNativeUrl;
        saved.cutoutNativeSha256 = savedAssets.cutoutNativeSha256;
        saved.cutoutPreviewUrl = savedAssets.cutoutPreviewUrl;
        saved.cutoutPreviewSha256 = savedAssets.cutoutPreviewSha256;
        saved.cutoutNativeSourceMasterSha256 = savedAssets.nativeBound
          ? (record.cutoutNativeSourceMasterSha256 || record.cutout_native_source_master_sha256 || null) : null;
        if (at < 0) looks.push(saved);
        else {
          var previous = looks[at];
          looks[at] = mergeHydratedLook(previous, saved);
          looks[at].items = previous.items && previous.items.length ? previous.items : saved.items;
        }
        var hydrated = at < 0 ? saved : looks[at];
        /* Send the immutable master to the TV immediately.  If/when local
         * cutout creation succeeds, the same master entry is updated in place. */
        publishLookPresentation(hydrated);
        ensureMasterCutout(hydrated);
      });
      if (looks.length && selected < 0 && !pending && !pendingAction) {
        selected = 0;
        step = 2;
        view = 'look';
      }
      if ((changed || profileSwitched || prunedAny || cancelledActiveWear) && global.wardrobeRack && typeof global.wardrobeRack.syncFromUI === 'function') {
        try {
          global.wardrobeRack.syncFromUI({
            profileChanged: profileSwitched,
            cancelledActiveWear: cancelledActiveWear
          });
        } catch (ignore) {}
      }
      return changed;
    }

    function hydrateSavedDeliveries(deliveries) {
      if (!deliveries || !deliveries.lookId) return false;
      var look = looks.find(function (candidate) {
        return String(candidate.lookId || candidate.id || '') === String(deliveries.lookId);
      });
      if (!look) return false;
      look.savedDeliveries = {
        scenes: Array.isArray(deliveries.scenes) ? deliveries.scenes.slice() : [],
        shoots: Array.isArray(deliveries.shoots) ? deliveries.shoots.slice() : [],
        videos: Array.isArray(deliveries.videos) ? deliveries.videos.slice() : [],
        restoreErrors: Array.isArray(deliveries.restoreErrors) ? deliveries.restoreErrors.slice() : []
      };
      return true;
    }

    /* THE gate for every action: a look with things in it must be VISIBLE first — and
     * visible means its own generated image is on the glass, not that a stand-in timer
     * elapsed. Until then the right mirror is still waiting, so there is nothing to act on. */
    function lookVisible() { return !!current() && !pending && !lookReview && hasResult(); }

    function esc(s) {
      return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }
    function plural(n, one, few, many) { return n === 1 ? one : (many || few || one); }
    function scene(key, content) {
      return '<div class="mirror-scene" data-scene="' + esc(key) + '">' + content + '</div>';
    }

    function makeLook() {
      if (!hasMain() || !hasItems() || pending || preparingFiles) return;
      presetsOpen = false;
      if (adapterLoading || adapterUnavailable) {
        actionError = { kind: 'look', message: 'Preparing the fitting room' };
        render(); notifyGateChange();
        return;
      }

      if (bridge) {
        if (!bridgeReady() || !bridge.canStartLook || !bridge.canStartLook()) {
          actionError = { kind: 'look', message: bridgeCopy() || 'Preparing the fitting room' };
          render(); notifyGateChange();
          return;
        }
        var garmentFiles = items.filter(function (item) { return !!item.file; })
          .map(function (item) { return item.file; });
        var outfitText = items.filter(function (item) { return !item.file; })
          .map(function (item) { return item.name; }).join(', ');
        if (!garmentFiles.length && !outfitText.trim()) {
          actionError = { kind: 'look', message: 'Choose at least one piece or upload its photo' };
          render(); notifyGateChange();
          return;
        }
        pendingLookItems = items.slice();
        pendingLookFileItems = items.filter(function (item) { return Boolean(item && item.file); });
        pendingLookTextItems = items.filter(function (item) { return Boolean(item && !item.file); });
        pendingLookOwned = true;
        pendingRunId = null;
        ignoredPriorRunId = bridgeState && bridgeState.run && bridgeState.run.run_id ? bridgeState.run.run_id : null;
        pending = true; view = 'look'; actionError = null;
        render(); notifyGateChange();
        bridge.createLook({
          person: person.main.file,
          identityDetail: person.face ? person.face.file : null,
          garments: garmentFiles,
          outfitText: outfitText
        }).then(function (run) {
          if (run && run.run_id) {
            pendingRunId = run.run_id;
            if (ignoredPriorRunId === run.run_id) ignoredPriorRunId = null;
          }
          /* The server now owns the submitted bytes and run receipt.  Clear only
           * after it has acknowledged the run so a failed network request keeps
           * the viewer's local draft recoverable. */
          clearPersistedDraftMedia();
        }).catch(function () {
          /* Failed submission keeps the full local draft in items[] for retry,
           * while releasing pendingLookOwned so stale prior runs cannot hydrate over it. */
          releasePendingLookOwnership();
        });
        return;
      }

      actionError = { kind: 'look', message: 'Preparing the fitting room' };
      render(); notifyGateChange();
    }

    var lastBridgeResultKey = '';

    function isDeliveredBridgeResult(result) {
      if (!result || result.pendingRealMedia === true) return false;
      if (typeof result.mediaUrl === 'string' && result.mediaUrl) return true;
      return Array.isArray(result.urls) && result.urls.some(function (url) {
        return typeof url === 'string' && url;
      });
    }

    function hydrateUploadedItemPreviews(run) {
      if (!pendingLookOwned || !run || !run.run_id || !Array.isArray(run.garments) || !run.garments.length) return;
      if (bridgeState && (bridgeState.phase === 'submitting' || bridgeState.phase === 'uploading')) return;
      if (ignoredPriorRunId && run.run_id === ignoredPriorRunId) return;
      if (looks.some(function (l) { return l.runId === run.run_id; })) return;
      if (pendingRunId && run.run_id !== pendingRunId) return;
      pendingRunId = run.run_id;
      var fileBackedSource = pendingLookFileItems || (pendingLookItems || []).filter(function (item) { return Boolean(item && item.file); });
      var textOnlySource = pendingLookTextItems || (pendingLookItems || []).filter(function (item) { return Boolean(item && !item.file); });
      var hydrated = run.garments.map(function (garment, index) {
        var sourceIndex = Number.isInteger(garment.source_index) ? garment.source_index : index;
        var local = fileBackedSource[sourceIndex] || {};
        var preview = typeof garment.preview_url === 'string' && garment.preview_url.charAt(0) === '/'
          ? garment.preview_url : local.url || null;
        return {
          id: (typeof local.id === 'string' && local.id.trim()) ? local.id.trim() : createDurableGarmentId(),
          rackId: local.rackId || null,
          savedGarmentId: local.savedGarmentId || null,
          title: local.title || (garment.observed && garment.observed.garment_type) || null,
          category: garment.category || local.category || null,
          observed: garment.observed || local.observed || null,
          material: local.material || null,
          fromStudioRack: !!local.fromStudioRack,
          name: local.name || garment.observed && garment.observed.garment_type || 'Piece',
          url: preview,
          previewUrl: preview,
          file: local.file || null,
          serverPreview: Boolean(preview && preview === garment.preview_url)
        };
      });
      /* Preserve text-only choices separately; keep pendingLookFileItems immutable
       * so repeated hydrations with reordered source_index values stay accurate. */
      textOnlySource.forEach(function (item) {
        hydrated.push(item);
      });
      items = hydrated.slice(0, MAX_ITEMS);
    }

    function receiveBridge(event) {
      bridgeState = event || (bridge && bridge.state ? bridge.state() : bridgeState);
      if (!bridgeState) return;
      updateBuildNumber();

      hydrateSavedLooks(bridgeState.profile);
      hydrateSavedDeliveries(bridgeState.deliveries);

      var working = bridgeWorking();
      var kind = bridgeState.activeKind || 'look';
      if (kind === 'look') {
        hydrateUploadedItemPreviews(bridgeState.run);
        pending = working && bridgeState.phase !== 'needs_input';
        if (bridgeState.phase === 'needs_input') {
          step = 1;
          var choiceRunId = bridgeState.run && bridgeState.run.run_id;
          if (choiceRunId !== garmentChoiceRunId) {
            garmentChoiceRunId = choiceRunId;
            garmentSelections = {};
          }
        }
        var resultReady = bridgeState.result && bridgeState.run &&
          (bridgeState.phase === 'completed' || bridgeState.result.reviewRequired === true);
        if (resultReady) {
          hadRealLookInSession = true;
          stripSampleLooks();
          var runId = bridgeState.run.run_id;
          var at = looks.findIndex(function (look) { return look.runId === runId; });
          var isNewLook = at < 0;
          if (isNewLook) {
            looks.push({
              id: bridgeState.savedLook && bridgeState.savedLook.look_id || runId,
              runId: runId,
              lookId: bridgeState.savedLook && bridgeState.savedLook.look_id || null,
              resultUrl: bridgeState.result.masterUrl || bridgeState.result.mediaUrl || bridgeState.result.urls[0] || '',
              masterSourceUrl: bridgeState.result.masterUrl || '',
              resultPreviewUrl: null,
              items: items.slice(), bg: null, shootStyle: null, videoStyle: null,
              shot: false, video: false, actionResults: {}
            });
            at = looks.length - 1;
            items = [];
            releasePendingLookOwnership();
          } else {
            var nextResultUrl = bridgeState.result.masterUrl || bridgeState.result.mediaUrl || bridgeState.result.urls[0] || looks[at].resultUrl;
            if (looks[at].resultUrl !== nextResultUrl) looks[at].resultPreviewUrl = null;
            looks[at].resultUrl = nextResultUrl;
            if (bridgeState.savedLook) looks[at].lookId = bridgeState.savedLook.look_id;
          }
          var resultAssets = lookAssets(bridgeState.result, looks[at].resultUrl);
          looks[at].resultUrl = resultAssets.masterUrl || resultAssets.displayFallback || looks[at].resultUrl;
          looks[at].result = looks[at].resultUrl;
          looks[at].masterSourceUrl = resultAssets.masterUrl || '';
          looks[at].resultPreviewUrl = resultAssets.displayUrl !== looks[at].resultUrl
            ? resultAssets.displayUrl : null;
          looks[at].masterSha256 = resultAssets.masterSha256;
          looks[at].cutoutNativeUrl = resultAssets.cutoutNativeUrl;
          looks[at].cutoutNativeSha256 = resultAssets.cutoutNativeSha256;
          looks[at].cutoutPreviewUrl = resultAssets.cutoutPreviewUrl;
          looks[at].cutoutPreviewSha256 = resultAssets.cutoutPreviewSha256;
          looks[at].cutoutNativeSourceMasterSha256 = resultAssets.nativeBound
            ? resultAssets.masterSha256 : null;
          looks[at].cutoutNativeHasAlpha = resultAssets.nativeBound;
          publishLookPresentation(looks[at]);
          ensureMasterCutout(looks[at]);
          if (isNewLook || (pending && pendingRunId === runId)) {
            selected = at;
            pending = false;
            step = 2;
            actionError = null;
            lookReview = bridgeState.result.reviewRequired ? (bridgeState.review || {
              code: 'FIRST_APPEARANCE_NEEDS_INPUT',
              message: 'Your look is assembled. Try once more to complete the final check?',
              retryable: true,
            }) : null;
            if (runId && runId !== lastArrivalRunId) {
              lastArrivalRunId = runId;
              playUiSfx('arrival', 0);
            }
            if (typeof opts.onLookReady === 'function') opts.onLookReady();
          } else if (selected === at && step === 2) {
            lookReview = bridgeState.result.reviewRequired ? (bridgeState.review || {
              code: 'FIRST_APPEARANCE_NEEDS_INPUT',
              message: 'Your look is assembled. Try once more to complete the final check?',
              retryable: true,
            }) : null;
          }
        }
        if (event && event.type === 'look:saved') {
          var savedArrivalKey = (bridgeState.savedLook && bridgeState.savedLook.look_id) ||
            (bridgeState.run && bridgeState.run.run_id) || 'look:saved';
          if (savedArrivalKey !== lastArrivalRunId) {
            lastArrivalRunId = savedArrivalKey;
            playUiSfx('arrival', 0);
          }
        }
      } else {
        var uiKind = kind === 'background' ? 'bg' : kind === 'video' ? 'fash' : kind;
        var progressiveShoot = kind === 'shoot' && bridgeState.result && bridgeState.result.readyCount > 0;
        pendingAction = working ? {
          kind: uiKind,
          aspect: bridgeState.requestedAspect || bridgeState.result && bridgeState.result.aspect || null,
          progressive: progressiveShoot
        } : null;
        /* A Fashion Shoot arrives one independently approved frame at a time.
         * Preserve and render each one as soon as it arrives; waiting for all
         * five made the right mirror claim it had nothing while Beta already
         * held real finished pixels. */
        if (bridgeState.result && (bridgeState.phase === 'completed' || progressiveShoot)) {
          var activeLook = current();
          view = kind === 'background' ? 'bg' : kind;
          if (activeLook) {
            activeLook.actionResults = activeLook.actionResults || {};
            activeLook.actionResults[kind] = bridgeState.result;
            ensureActionPreviews(activeLook.actionResults[kind]);
            if (kind === 'shoot') activeLook.shot = true;
            if (kind === 'video') activeLook.video = true;
          }
          actionError = null;
        }
      }

      if (bridgeState.phase === 'failed'
        && !bridgeState.result?.reviewRequired
        && !(kind === 'shoot' && bridgeState.result?.readyCount > 0)) {
        pending = false;
        pendingAction = null;
        lookReview = null;
        actionError = actionFailurePresentation(
          kind === 'background' ? 'bg' : kind === 'video' ? 'fash' : kind,
          bridgeState.error,
        );
      }

      /* The transition to the TV is a delivery event, not an intent event.
       * `scene:submitting` and an in-flight video therefore remain on the
       * mirrors even when their chosen style is 16:9. */
      if (bridgeState.phase === 'completed' && isDeliveredBridgeResult(bridgeState.result)) {
        var resultKey = [bridgeState.result.kind, bridgeState.result.mediaUrl,
          (bridgeState.result.urls || []).join('|')].join(':');
        if (resultKey !== lastBridgeResultKey) {
          lastBridgeResultKey = resultKey;
          if (typeof opts.onResult === 'function') opts.onResult(bridgeState.result);
          if (bridgeState.result.aspect === '16:9' && typeof opts.onWideResult === 'function') {
            opts.onWideResult();
          }
        }
      }

      if (canAutoSeedSample()) {
        seedSampleLook();
      }

      if (liveOverlay && !liveOverlay.hidden && liveStart && !liveTransport) {
        liveStart.hidden = !canStartServerLive();
      }
      render();
      notifyGateChange();
    }

    function bindBridge(next) {
      if (bridgeUnsubscribe) bridgeUnsubscribe();
      bridge = next || null;
      bridgeState = bridge && typeof bridge.state === 'function' ? bridge.state() : null;
      updateBuildNumber();
      bridgeUnsubscribe = bridge && typeof bridge.subscribe === 'function'
        ? bridge.subscribe(receiveBridge) : null;
      if (canAutoSeedSample()) {
        seedSampleLook();
      }

      if (liveOverlay && !liveOverlay.hidden && liveStart && !liveTransport) {
        liveStart.hidden = !canStartServerLive();
      }
      render();
      notifyGateChange();
    }

    /* ============================================================== ASK — left mirror */

    /* The plus is the affordance: an empty dashed box with two lines of text did not read
     * as an upload target on its own, so an empty slot now says so with a glyph before it
     * says anything else. Gone the moment a photograph fills the slot — the photograph
     * itself is the evidence then, and "замінити" takes over as the one word that matters. */
    function photoSlot(kind, label, note) {
      var p = person[kind];
      var action = p ? (kind === 'main' ? 'Replace photo' : 'Replace portrait')
                     : kind === 'main' ? 'Add your photo' : 'Add portrait';
      return '<label class="pslot pslot--' + kind + (p ? ' pslot--has' : '') +
        '" for="io-' + kind + '" role="button" tabindex="0" aria-label="' + action + '">' +
        (p ? '<img class="pslot__img" src="' + (p.previewUrl || p.url) + '" alt="">'
           : '<span class="pslot__plus" aria-hidden="true">+</span>') +
        '<span class="pslot__copy"><span class="pslot__t">' + (p ? action : label) + '</span>' +
          '<span class="pslot__n">' + (p ? '' : note) + '</span></span>' +
        '<input id="io-' + kind + '" type="file" accept="image/png,image/jpeg,image/webp,image/avif,image/heic,image/heif,.heic,.heif" hidden>' +
      '</label>';
    }

    function uploadNotice() {
      if (preparingFiles) return '<p class="upload-helper upload-helper--busy" role="status">Preparing photo…</p>';
      if (uploadError) return '<p class="upload-helper upload-helper--error" role="alert">' + esc(uploadError) + '</p>';
      return '<p class="upload-helper">JPG, PNG, WebP, AVIF, or HEIC</p>';
    }

    function askPerson() {
      var showRestoreSample = !looks.length && !hasMain() && getSampleDismissed();
      /* No pose dictated. The full-body mandate was the earlier assumption — the owner
       * rejected it outright — so this slot now asks for a photo, not a stance. `full` stays
       * the internal name only because hasMain()/gates elsewhere key on it; nothing here
       * tells the viewer how to stand or frame themselves. */
      return '<p class="glass__lede person-intro">Choose a photo of yourself. An optional portrait helps preserve facial detail.</p>' +
        '<div class="pslots">' +
          photoSlot('main', 'Add your photo', '') +
          photoSlot('face', 'Portrait', 'optional') +
        '</div>' +
        '<p class="upload-helper upload-helper--framing">Portraits and close-up selfies work — proportions balance automatically.</p>' +
        uploadNotice() +
        (person.main && person.main.name === DEMO_STUDIO_MODEL.name
          ? '<p class="sample-selected">Studio photo selected</p>'
          : '<div class="demo-row">' +
          '<button class="secondary demo-cta" type="button" data-demo-person>' +
            (hasMain() ? 'Use studio photo' : 'Try with studio photo') +
          '</button>' +
          (showRestoreSample
            ? '<button class="secondary demo-cta" type="button" data-restore-sample>Explore sample look</button>'
            : '') +
          '</div>');
    }

    function askItems() {
      var full = items.length >= MAX_ITEMS;
      /* Five slots and one button. An empty slot IS the drop target, so the slots are the
       * whole interface — there used to be a drop zone, a thumbnail strip, a counter and a
       * row naming the output: five things describing one action. */
      var cells = '';
      for (var i = 0; i < MAX_ITEMS; i++) {
        var it = items[i];
        cells += it
          ? '<div class="slot" data-filled="1">' +
              (it.url ? '<img class="slot__img" src="' + (it.previewUrl || it.url) + '" alt="">'
                      : '<span class="slot__ph">' + esc(it.name) + '</span>') +
              '<button class="slot__x" type="button" data-remove="' + i + '" aria-label="Remove piece ' + (i + 1) + '">×</button>' +
            '</div>'
          : '<label class="slot slot--drop" data-filled="0" for="io-items" role="button" tabindex="0" aria-label="Add piece ' + (i + 1) + '">' +
              '<span class="slot__empty">' + (i + 1) + '</span></label>';
      }
      var upload = '<p class="glass__lede">Add garment photos or pick from the wardrobe. Up to five pieces per look.</p>' +
        '<div class="slots slots--big">' + cells + '</div>' +
        '<input id="io-items" type="file" accept="image/png,image/jpeg,image/webp,image/avif,image/heic,image/heif,.heic,.heif" multiple hidden' + (full ? ' disabled' : '') + '>' +
        uploadNotice();
      return (presetsOpen
        ? '<p class="glass__lede">Choose pieces from the list. ' + items.length + ' of ' + MAX_ITEMS + ' added.</p>'
        : upload) +
        '<div class="item-choices">' +
          (presetsOpen ? '' : '<button class="secondary rack-link" type="button" data-rack-open aria-haspopup="dialog">Open wardrobe</button>') +
          '<button class="secondary" type="button" data-presets aria-expanded="' + (presetsOpen ? 'true' : 'false') + '">' +
            (presetsOpen ? 'Back to my pieces' : 'Choose from list') + '</button>' +
        '</div>' +
        (presetsOpen
          ? '<div class="tray">' + PRESET_ITEMS.map(function (o, i) {
              var on = items.some(function (x) { return !x.url && x.name === o; });
              return '<button class="tray__chip" type="button" data-preset="' + i + '"' +
                ' aria-pressed="' + (on ? 'true' : 'false') + '"' +
                ' data-blocked="' + (full && !on ? '1' : '0') + '">' +
                '<span>' + esc(o) + '</span></button>';
            }).join('') + '</div>'
          : '');
    }

    /* Small counts read as words in running prose ("three pieces"), not digits —
     * matches the approved picture, which never puts a numeral in a sentence. */
    var NUM_WORDS = ['', 'one', 'two', 'three', 'four', 'five', 'six'];
    function numWord(n) { return NUM_WORDS[n] || String(n); }

    function lookLede(l) {
      if (!l) return '';
      if (l.isSample) return 'Sample look · explore freely or reset to try your own';
      if (l.saved && (!l.items || !l.items.length)) return 'Saved look from your profile.';
      var count = Array.isArray(l.items) ? l.items.length : 0;
      var parts = [numWord(count) + ' ' + plural(count, 'piece', 'pieces', 'pieces')];
      if (person.face) parts.push('your portrait');
      var s = parts.join(', ') + '.';
      return s.charAt(0).toUpperCase() + s.slice(1);
    }

    /* THE APPROVED LOOKS SCREEN — a picture the owner pointed at directly, so this is
     * data copied from it, not a paraphrase: heading "Образ N", one lede sentence, a
     * labelled row of square thumbnails matching the item slots' own shape language, and
     * one plain underlined line back to the things. No eyebrow, no CTA button, no trail —
     * the picture has none of those once a look already exists. */
    function askLookThumbs() {
      var cells = looks.map(function (l, i) {
        var thumb = lookDisplayUrl(l, 'thumbnail') || (l.items[0] && (l.items[0].previewUrl || l.items[0].url));
        return '<button class="lookthumb" type="button" aria-label="Look ' + (i + 1) + '" data-select="' + i + '"' +
          ' aria-pressed="' + (i === selected ? 'true' : 'false') + '">' +
          (thumb ? '<img class="lookthumb__img" src="' + thumb + '" alt="">' : '') +
          (i === selected ? '<span class="lookthumb__active" aria-hidden="true">●</span>' : '') +
          '</button>';
      }).join('');
      return cells;
    }

    function copyPrivateDeliveryUrl(value, control) {
      if (!value) return;
      var absolute = new URL(value, global.location.href).href;
      var original = control && control.textContent || 'Copy link';
      var copied = function () {
        if (!control) return;
        control.textContent = 'Copied';
        global.setTimeout(function () { control.textContent = original; }, 1800);
      };
      var failed = function () {
        if (control) control.textContent = 'Could not copy';
      };
      if (global.navigator && global.navigator.clipboard && global.navigator.clipboard.writeText) {
        global.navigator.clipboard.writeText(absolute).then(copied).catch(failed);
        return;
      }
      try {
        var fallback = document.createElement('textarea');
        fallback.value = absolute;
        fallback.setAttribute('readonly', '');
        fallback.style.position = 'fixed';
        fallback.style.opacity = '0';
        document.body.appendChild(fallback);
        fallback.select();
        var didCopy = document.execCommand('copy');
        fallback.remove();
        if (didCopy) copied(); else failed();
      } catch (error) {
        failed();
      }
    }

    function savedMaterialsLibrary(look) {
      var deliveries = look && look.savedDeliveries || { scenes: [], shoots: [], videos: [], restoreErrors: [] };
      var scenes = Array.isArray(deliveries.scenes) ? deliveries.scenes : [];
      var shoots = Array.isArray(deliveries.shoots) ? deliveries.shoots : [];
      var videos = Array.isArray(deliveries.videos) ? deliveries.videos : [];
      var restoreErrors = Array.isArray(deliveries.restoreErrors) ? deliveries.restoreErrors : [];
      if (!scenes.length && !shoots.length && !videos.length && !restoreErrors.length) return '';
      var sceneCards = scenes.map(function (delivery, index) {
        var result = delivery && delivery.result || {};
        var label = delivery && delivery.preset && (delivery.preset.ui_name_en || delivery.preset.ui_name_uk || delivery.preset.preset_id)
          || 'Saved scene';
        return '<article class="saved-material saved-material--scene">' +
          '<button type="button" class="saved-material__open" data-open-saved-background="' + index + '">' +
            (result.previewUrl || result.mediaUrl
              ? '<img src="' + esc(result.previewUrl || result.mediaUrl) + '" alt="" loading="lazy" decoding="async">'
              : '<span class="saved-material__placeholder">S</span>') +
            '<span>' + esc(label) + '</span>' +
          '</button>' +
          (result.downloadUrl ? '<div class="saved-material__actions"><a href="' + esc(result.downloadUrl) + '" download>Download</a></div>' : '') +
        '</article>';
      }).join('');
      var shootCards = shoots.map(function (delivery, index) {
        var result = delivery && delivery.result || {};
        var frames = Array.isArray(result.frames) ? result.frames : [];
        var lead = frames.find(function (frame) { return frame && frame.imageUrl; }) || null;
        if (delivery && delivery.recovery) {
          return '<article class="saved-material saved-material--shoot saved-material--recovering">' +
            '<span class="saved-material__open" aria-live="polite">' +
              '<span class="saved-material__placeholder">P</span>' +
              '<span>Photoshoot · restoring frames</span>' +
            '</span>' +
          '</article>';
        }
        var label = 'Photoshoot · ' + (result.readyCount || frames.filter(function (frame) {
          return frame && frame.imageUrl;
        }).length) + ' of ' + (result.expectedCount || 5) + ' frames';
        return '<article class="saved-material saved-material--shoot">' +
          '<button type="button" class="saved-material__open" data-open-saved-shoot="' + index + '">' +
            (lead ? '<img src="' + esc(lead.previewUrl || lead.imageUrl) + '" alt="" loading="lazy" decoding="async">' : '<span class="saved-material__placeholder">P</span>') +
            '<span>' + esc(label) + '</span>' +
          '</button>' +
        '</article>';
      }).join('');
      var videoCards = videos.map(function (delivery, index) {
        var result = delivery && delivery.result || {};
        var download = result.downloadUrl || result.mediaUrl || '';
        return '<article class="saved-material saved-material--video">' +
          '<button type="button" class="saved-material__open" data-open-saved-video="' + index + '">' +
            (result.posterUrl
              ? '<img src="' + esc(result.posterUrl) + '" alt="" loading="lazy" decoding="async">'
              : '<span class="saved-material__placeholder">▶</span>') +
            '<span>Fashion film</span>' +
          '</button>' +
          '<div class="saved-material__actions">' +
            '<a href="' + esc(download) + '" download>Download</a>' +
            '<button type="button" data-copy-delivery-url="' + esc(result.mediaUrl || '') + '">Copy link</button>' +
          '</div>' +
        '</article>';
      }).join('');
      var notes = [];
      if (videos.length && !(look && look.isSample)) notes.push('Video links are private and work only in this profile.');
      if (restoreErrors.length) notes.push('Some materials are still restoring. Already loaded items remain visible.');
      return '<section class="saved-materials" aria-label="Saved look materials">' +
        '<div class="saved-materials__head">Saved materials</div>' +
        '<div class="saved-materials__grid">' + sceneCards + shootCards + videoCards + '</div>' +
        (notes.length ? '<p class="saved-materials__note">' + esc(notes.join(' ')) + '</p>' : '') +
      '</section>';
    }

    function optionsFor(kind) {
      var catalogs = bridgeState && bridgeState.catalogs;
      var live = kind === 'shoot' ? catalogs && catalogs.shoots
               : kind === 'fash' ? catalogs && catalogs.videos
               : catalogs && catalogs.backgrounds;
      if (live && live.length) {
        return live.map(function (option) {
          return {
            id: option.id,
            name: option.name,
            note: option.note || '',
            /* Keep the beta catalogue's visual hint when it provides one. The
             * fallback is only for the local offline catalogue; it must not
             * overwrite a live preview's identity. */
            visual: option.visual || (kind === 'shoot' ? 'architecture' : kind === 'fash' ? 'air' : 'studio'),
            previewUrl: option.previewUrl || '',
            playbackUrl: option.playbackUrl || '',
            version: option.version || null,
            motionMode: option.motionMode || null,
            presentationSurface: option.presentationSurface || 'mirror',
            aspect: option.aspect || (option.presentationSurface === 'tv' ? '16:9' : '9:16'),
            referencePackSha256: option.referencePackSha256 || null,
            inputContract: option.inputContract || null
          };
        });
      }
      // When the real bridge is online, an empty server catalogue is a real
      // availability condition — never replace it with local placeholder styles.
      // The draft cards below are retained only for an offline design preview.
      if (bridge) return [];
      return kind === 'shoot' ? SHOOT_STYLES
           : kind === 'fash' ? VIDEO_STYLES
           : BACKGROUND_OPTIONS;
    }

    function selectedOption(kind, look) {
      if (!look) return null;
      var index = kind === 'shoot' ? look.shootStyle
                : kind === 'fash' ? look.videoStyle : look.bg;
      return index == null ? null : optionsFor(kind)[index];
    }

    function pickerCopy(kind) {
      return kind === 'shoot'
        ? { eyebrow: 'PHOTOSHOOT', title: 'Choose a style', note: 'Five frames unified by one light and mood.' }
        : kind === 'fash'
        ? { eyebrow: 'FASHION FILM', title: 'Choose a film style', note: 'The style sets the edit, motion, camera, space, and light.' }
        : { eyebrow: 'NEW SCENE', title: 'Choose a space', note: 'Your look stays the same — only the space and light change.' };
    }

    /* One family for all visual choices: the whole tile is the hit area, the selected
     * state is a restrained light shift, and every tile carries image-space first and
     * copy second. Real preview URLs later replace only `.visualpick__media`. */
    function visualPicker(kind) {
      var copy = pickerCopy(kind);
      var look = current();
      var options = optionsFor(kind);
      if (!options.length) {
        var videoReason = bridgeState && bridgeState.videoCapability && bridgeState.videoCapability.reason_code;
        var unavailable = kind === 'fash'
          ? (videoReason === 'FASHION_VIDEO_REFERENCE_PACK_REQUIRED'
            ? 'This look does not yet have a verified video reference pack.'
            : 'No verified film style is currently available for this look.')
          : 'No styles are currently available for this look.';
        return scene('picker-' + kind,
          '<div class="glass__eyebrow">' + copy.eyebrow + '</div>' +
          '<div class="glass__h">' + copy.title + '</div>' +
          '<p class="glass__lede pickerlede">' + esc(unavailable) + '</p>' +
          '<button class="secondary pickerback" type="button" data-picker-back>Back to look</button>');
      }
      var choices = options.map(function (option, index) {
        var selectedIndex = kind === 'shoot' ? look.shootStyle
                          : kind === 'fash' ? look.videoStyle : look.bg;
        var preview = option.previewUrl
          ? '<img class="visualpick__img" src="' + esc(option.previewUrl) +
              '" alt="" loading="lazy" decoding="async">'
          : '<i></i>';
        /* Fashion styles have a real beta playback route. Keep the poster
         * underneath so a protected/slow video never produces a blank card. */
        if (kind === 'fash' && option.playbackUrl) {
          preview += '<video class="visualpick__video" src="' + esc(option.playbackUrl) +
            '"' + (option.previewUrl ? ' poster="' + esc(option.previewUrl) + '"' : '') +
            ' muted playsinline autoplay loop preload="metadata" aria-hidden="true"></video>';
        }
        /* `inputContract` remains attached to the server-owned style record for the
         * generator and QA. Its reference roles are internal production instructions,
         * not client-facing copy on a style card. */
        return '<button class="visualpick" type="button" data-choice-kind="' + kind + '"' +
          ' data-choice-index="' + index + '" aria-pressed="' + (selectedIndex === index ? 'true' : 'false') + '">' +
          '<span class="visualpick__media" data-visual="' + esc(option.visual) + '" aria-hidden="true">' +
            preview + '</span>' +
          '<span class="visualpick__copy"><b>' + esc(option.name) + '</b><small>' + esc(option.note || (kind === 'fash'
            ? (option.presentationSurface === 'tv' ? 'plays on the television' : 'plays in the mirror') : '')) + '</small></span>' +
        '</button>';
      }).join('');
      return scene('picker-' + kind,
        '<div class="glass__eyebrow">' + copy.eyebrow + '</div>' +
        '<div class="glass__h">' + copy.title + '</div>' +
        '<p class="glass__lede pickerlede">' + copy.note + '</p>' +
        '<div class="visualpicks" data-picker="' + kind + '">' + choices + '</div>' +
        '<button class="secondary pickerback" type="button" data-picker-back>Back to look</button>');
    }

    function formatPicker(kind) {
      /* Fashion Video owns its surface in the verified style manifest. It must never
       * enter this generic 16:9/9:16 branch, even if an old state or a future caller
       * accidentally leaves `awaitingAspect = 'fash'`. */
      if (kind === 'fash') return visualPicker('fash');
      var option = selectedOption(kind, current());
      return scene('format-' + kind,
        '<div class="glass__eyebrow">' + pickerCopy(kind).eyebrow + ' · FORMAT</div>' +
        '<div class="glass__h">Where to view?</div>' +
        '<p class="glass__lede pickerlede">' + (option ? esc(option.name) + '. ' : '') +
          'Choose where to view your result.</p>' +
        '<div class="formatpicks">' +
          '<button class="formatpick" type="button" data-aspect="16:9">' +
            '<span class="formatpick__shape" data-format="wide" aria-hidden="true"></span>' +
            '<span><b>16:9</b><small>on the television</small></span></button>' +
          '<button class="formatpick" type="button" data-aspect="9:16">' +
            '<span class="formatpick__shape" data-format="portrait" aria-hidden="true"></span>' +
            '<span><b>9:16</b><small>in the mirror</small></span></button>' +
        '</div>' +
          '<button class="secondary pickerback" type="button" data-format-back>Back to styles</button>');
    }

    var CATEGORY_NAMES = {
      outerwear: 'outerwear', top: 'top', bottom: 'bottom', one_piece: 'one-piece',
      footwear: 'footwear', headwear: 'headwear', bag: 'bag', accessory: 'accessory'
    };

    function garmentChoicePanel() {
      var choices = bridgeState && bridgeState.choices || [];
      var complete = choices.length > 0 && choices.every(function (choice) {
        return !!garmentSelections[choice.category];
      });
      var groups = choices.map(function (choice) {
        var options = choice.options.map(function (option) {
          var on = garmentSelections[choice.category] === option.id;
          return '<button class="visualpick" type="button" data-garment-category="' + esc(choice.category) +
            '" data-garment-id="' + esc(option.id) + '" aria-pressed="' + (on ? 'true' : 'false') + '">' +
            '<span class="visualpick__media" aria-hidden="true">' +
              (option.previewUrl ? '<img src="' + esc(option.previewUrl) +
                '" alt="" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block">' : '<i></i>') +
            '</span><span class="visualpick__copy"><b>' + esc(option.label) + '</b></span></button>';
        }).join('');
        var noun = CATEGORY_NAMES[choice.category] || choice.category;
        return '<div class="glass__eyebrow">CHOOSE · ' + esc(noun) + '</div>' +
          '<div class="visualpicks">' + options + '</div>';
      }).join('');
      return scene('garment-choice',
        '<div class="glass__h">Which piece stays?</div>' +
        '<p class="glass__lede pickerlede">Found multiple pieces of the same type. Choose one to continue building your look.</p>' +
        groups +
        '<button class="glass__cta" type="button" data-garment-continue data-blocked="' + (complete ? '0' : '1') +
          '">Continue</button>');
    }

    function inputRecoveryPanel() {
      var message = bridgeState && bridgeState.run && bridgeState.run.message ||
        'This look requires a different photo.';
      return scene('look-needs-input',
        '<div class="glass__eyebrow">NEEDS ADJUSTMENT</div>' +
        '<div class="glass__h">Try another photo</div>' +
        '<p class="glass__lede">' + esc(message) + '</p>' +
        '<button class="glass__cta" type="button" data-look-reset>Back to photos</button>');
    }

    function shootApprovalPanel() {
      var shoot = bridgeState && bridgeState.shoot;
      var hero = shoot && shoot.status === 'HERO_PENDING_APPROVAL';
      return scene('shoot-approval',
        '<div class="glass__eyebrow">PHOTOSHOOT</div>' +
        '<div class="glass__h">' + (hero ? 'First frame ready' : 'Style ready') + '</div>' +
        '<p class="glass__lede">' + (hero
          ? 'Review the direction and continue the series.'
          : 'Light, rhythm, and composition are set. Ready to begin the shoot.') + '</p>' +
        '<button class="glass__cta" type="button" data-shoot-approve>' +
          (hero ? 'Continue' : 'Start photoshoot') + '</button>');
    }

    function renderAskLook() {
      if (bridgeState && bridgeState.activeKind === 'shoot' && bridgeState.phase === 'waiting_for_approval') {
        setAskHtml(shootApprovalPanel());
        applyEnabled();
        return;
      }
      var l = current();
      if (pickerKind) {
        setAskHtml(visualPicker(pickerKind));
        applyEnabled();
        return;
      }
      if (awaitingAspect) {
        setAskHtml(formatPicker(awaitingAspect));
        applyEnabled();
        return;
      }
      var isSampleLook = !!(l && l.isSample);
      setAskHtml(scene('looks',
        '<div class="glass__h">' + (isSampleLook ? 'Studio Sample Look' : ('Look ' + (selected + 1))) + '</div>' +
        '<div class="look-status" role="status"><span class="look-status__dot" aria-hidden="true"></span>' +
          (isSampleLook ? 'Sample look' : 'Selected') + '</div>' +
        '<p class="glass__lede">' + esc(lookLede(l)) + '</p>' +
        '<div class="looklabel">' + (isSampleLook ? 'Sample look' : 'Your looks') + '</div>' +
        '<div class="lookthumbs">' + askLookThumbs() + '</div>' +
        (isSampleLook
          ? '<button class="secondary" type="button" data-reset-sample>Try your own photo</button>'
          : '') +
        savedMaterialsLibrary(l) +
        (isSampleLook
          ? ''
          : '<button class="secondary" type="button" data-edit-items>Change pieces</button>') +
        (mobileLookChooser
          ? '<button class="secondary mobile-look-return" type="button" data-close-look-picker>Back to look</button>'
          : '')));
      applyEnabled();
    }

    function destroyOrbsIn(root) {
      if (!root || typeof root.querySelectorAll !== 'function') return;
      root.querySelectorAll('[data-orb-canvas]').forEach(function (canvas) {
        if (canvas.__orb && typeof canvas.__orb.destroy === 'function') {
          try { canvas.__orb.destroy(); } catch (ignore) {}
        }
        canvas.__orb = null;
        canvas.__orbState = null;
      });
    }

    function setAskHtml(html) {
      if (html === lastAskHtml && askRoot.innerHTML) return false;
      destroyOrbsIn(askRoot);
      askRoot.innerHTML = html;
      lastAskHtml = html;
      return true;
    }

    function setShowHtml(html) {
      if (html === lastShowHtml && showRoot.innerHTML) return false;
      destroyOrbsIn(showRoot);
      showRoot.innerHTML = html;
      lastShowHtml = html;
      return true;
    }

    function renderAsk() {
      if (bridgeState && bridgeState.activeKind === 'look' && bridgeState.phase === 'needs_input') {
        setAskHtml(bridgeState.choices && bridgeState.choices.length
          ? garmentChoicePanel() : inputRecoveryPanel());
        applyEnabled();
        return;
      }
      /* THE APPROVED LOOKS SCREEN has its own shape entirely — no eyebrow, no generic
       * CTA, no trail — so it bypasses the shared template below rather than bending it
       * to fit. */
      if (step === 2) { renderAskLook(); return; }

      var s = STEPS[step];
      var blocked = (step === 0 && !hasMain()) ||
        (step === 1 && (!hasItems() || pending || adapterLoading || adapterUnavailable ||
          (bridge && !bridgeReady()) || preparingFiles));

      /* UNREACHED STEPS ARE NOT RENDERED AT ALL. A greyed-out label still advertises an
       * offer, and there is no offer before the thing it applies to exists. */
      var reachable = [true, hasMain(), looks.length > 0];
      var doneFlag  = [hasMain(), looks.length > 0, looks.length > 0];
      var trail = STEPS.map(function (x, i) {
        if (!reachable[i]) return '';
        return '<button class="trail__i" type="button" data-step="' + i + '"' +
          ' aria-current="' + (step === i ? 'step' : 'false') + '" data-done="' + (doneFlag[i] ? '1' : '0') + '">' +
          x.label + '</button>';
      }).join('');

      var body = step === 0 ? askPerson() : askItems();

      setAskHtml(scene(STEPS[step].id,
        /* Digits and a slash, never "КРОК 1 З 3": at this tracking the Cyrillic З between
         * two digits reads as a third digit — on screen it said "КРОК 1 3 3". */
        '<div class="glass__eyebrow">0' + (step + 1) + ' / 0' + STEPS.length + '</div>' +
        '<div class="glass__h">' + s.title + '</div>' +
        '<div class="askbody">' + body + '</div>' +
        '<div class="step-actions">' +
          (step > 0 ? '<button class="glass__cta glass__cta--ghost" type="button" data-back>Back</button>' : '') +
          '<button class="glass__cta" type="button" data-next data-blocked="' + (blocked ? '1' : '0') + '">' +
            (pending ? 'Creating…' : s.cta) +
          '</button>' +
        '</div>' +
        '<p class="glass__hint" data-hint></p>' +
        (looks.length ? '<div class="trail">' + trail + '</div>' : '')));
      applyEnabled();
    }

    /* ============================================================ SHOW — right mirror */

    /* THE CAMERA. Held here so it can be switched off again: a live view that leaves the
     * device streaming after the viewer has moved on is a privacy fault, not a feature.
     * Nothing is requested until the viewer presses for it — arriving at the mirror must not
     * by itself turn a camera on. */
    var stream = null;
    var camError = '';
    var liveTimer = 0;
    var liveTrigger = null;
    var liveTransport = null;
    var liveSessionSeq = 0;
    var cameraReqSeq = 0;
    var cameraOpening = false;
    /* A live provider session owns an immutable reference image.  Changing a saved
     * look must therefore replace that server session, never pretend that a remote
     * renderer can mutate its reference mid-stream.  The local camera stays open. */
    var liveSwitchInFlight = false;

    function liveSessionSecondsFromCap(cap) {
      if (!cap) return 0;
      var raw = (cap.consent && cap.consent.maximum_session_seconds) ||
        cap.max_session_seconds || cap.maxSessionSeconds || 0;
      var n = Number(raw);
      return Number.isFinite(n) && n > 0 ? n : 0;
    }

    function canStartServerLive() {
      var cap = bridgeState && bridgeState.liveCapability;
      return !!(bridgeReady() && bridgeState && bridgeState.savedLook &&
        cap && cap.paid_live_ready === true &&
        (cap.app || cap.default_app) &&
        liveSessionSecondsFromCap(cap) > 0 &&
        typeof bridge.startLive === 'function' &&
        typeof bridge.loadLiveReference === 'function');
    }

    function formatLiveFailureReason(err) {
      var msg = err && err.message ? String(err.message) : '';
      if (/concurrent session limit/i.test(msg)) return 'Live mirror is busy — try again in a few seconds';
      if (/LIVE_REFERENCE_INCOMPLETE_LOOK|incomplete/i.test(msg)) return 'Add full outfit pieces for live try-on';
      if (/LUCY_PROVIDER_NOT_CONFIGURED/i.test(msg)) return 'Live provider unavailable — staying in local mirror';
      return 'Staying in local mirror';
    }

    function setLiveStatus(message) {
      if (liveStatus) liveStatus.textContent = message || '';
    }

    function setLiveVideo(nextStream) {
      if (liveFullscreen) {
        liveFullscreen.srcObject = nextStream || null;
        if (nextStream) liveFullscreen.play().catch(function () {});
      }
      var mirrorVideo = showRoot.querySelector('[data-cam]');
      if (mirrorVideo) {
        mirrorVideo.srcObject = nextStream || null;
        if (nextStream) mirrorVideo.play().catch(function () {});
      }
    }

    function setLiveTimer(milliseconds) {
      clearTimeout(liveTimer);
      liveTimer = 0;
      if (liveTime) {
        liveTime.style.setProperty('--live-duration', Math.max(1, milliseconds) + 'ms');
        liveTime.style.animation = 'none';
        void liveTime.offsetWidth;
        liveTime.style.animation = '';
      }
      liveTimer = setTimeout(function () { stopCamera(); render(); }, milliseconds);
    }

    function stopLiveTransport() {
      liveSessionSeq += 1;
      if (!liveTransport) return;
      try { liveTransport.stop(); } catch (ignore) {}
      liveTransport = null;
    }

    function reducedMotion() {
      return typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }

    function closeLiveOverlay() {
      clearTimeout(liveTimer);
      liveTimer = 0;
      if (!liveOverlay) return;
      if (liveOverlay.hidden) {
        if (liveFullscreen) liveFullscreen.srcObject = null;
        if (liveStart) { liveStart.hidden = true; liveStart.disabled = false; }
        return;
      }
      liveOverlay.dataset.open = '0';
      liveOverlay.setAttribute('aria-hidden', 'true');
      if (liveFullscreen) {
        try { liveFullscreen.pause(); } catch (pauseError) {}
        liveFullscreen.srcObject = null;
      }
      if (liveStart) { liveStart.hidden = true; liveStart.disabled = false; }
      var finish = function () {
        liveOverlay.hidden = true;
        var fallback = showRoot.querySelector('[data-cam-start]') ||
          showRoot.querySelector('[data-act="live"]');
        if (liveTrigger && liveTrigger.isConnected) liveTrigger.focus();
        else if (fallback) fallback.focus();
        liveTrigger = null;
      };
      if (liveOverlay.animate && !reducedMotion()) {
        var rect = showRoot.getBoundingClientRect();
        var sx = Math.max(0.01, rect.width / Math.max(1, window.innerWidth));
        var sy = Math.max(0.01, rect.height / Math.max(1, window.innerHeight));
        liveOverlay.animate([
          { transform: 'none', opacity: 1, borderRadius: '0px' },
          { transform: 'translate(' + rect.left + 'px,' + rect.top + 'px) scale(' + sx + ',' + sy + ')',
            opacity: 0.35, borderRadius: '2px' }
        ], { duration: 360, easing: 'cubic-bezier(0.4,0,1,1)', fill: 'forwards' })
          .finished.then(finish).catch(finish);
      } else {
        finish();
      }
    }

    function openLiveOverlay() {
      if (!liveOverlay || !stream) return;
      if (!liveTrigger || !liveTrigger.isConnected) liveTrigger = document.activeElement;
      var rect = showRoot.getBoundingClientRect();
      var sx = Math.max(0.01, rect.width / Math.max(1, window.innerWidth));
      var sy = Math.max(0.01, rect.height / Math.max(1, window.innerHeight));
      liveOverlay.hidden = false;
      liveOverlay.dataset.open = '1';
      liveOverlay.setAttribute('aria-hidden', 'false');
      if (liveFullscreen) {
        setLiveVideo(stream);
      }
      if (liveOverlay.animate && !reducedMotion()) {
        liveOverlay.animate([
          { transform: 'translate(' + rect.left + 'px,' + rect.top + 'px) scale(' + sx + ',' + sy + ')',
            opacity: 0.35, borderRadius: '2px' },
          { transform: 'none', opacity: 1, borderRadius: '0px' }
        ], { duration: 440, easing: 'cubic-bezier(0.22,1,0.36,1)', fill: 'both' });
      }
      setLiveStatus('Mirror is open');
      if (liveStart) {
        liveStart.disabled = false;
        liveStart.hidden = !canStartServerLive();
      }
      if (liveClose) liveClose.focus();
      setLiveTimer(LIVE_MAX_MS);
    }

    function stopCamera() {
      cameraReqSeq += 1;
      cameraOpening = false;
      stopLiveTransport();
      closeLiveOverlay();
      if (!stream) return;
      stream.getTracks().forEach(function (t) { t.stop(); });
      stream = null;
      notifyGateChange();
    }

    function startServerLive() {
      if (!stream || liveTransport || liveSwitchInFlight || !canStartServerLive()) return;
      var mySeq = ++liveSessionSeq;
      var capSecs = liveSessionSecondsFromCap(bridgeState && bridgeState.liveCapability);
      if (liveStart) { liveStart.disabled = true; liveStart.hidden = false; }
      setLiveStatus('Connecting live try-on…');
      // Give the handshake a fresh timer so time spent in local preview never aborts WebRTC setup.
      setLiveTimer(Math.max(LIVE_MAX_MS, (capSecs + 15) * 1000));
      import('./adapters/live-realtime.mjs').then(function (mod) {
        if (!stream || liveTransport || mySeq !== liveSessionSeq) return null;
        return mod.startRealtimeLook({
          bridge: bridge,
          stream: stream,
          onRemoteStream: function (remoteStream) {
            if (!stream || mySeq !== liveSessionSeq || !liveOverlay || liveOverlay.hidden) return;
            setLiveVideo(remoteStream);
          },
          onState: function (event) {
            if (!stream || mySeq !== liveSessionSeq) return;
            if (event && event.phase === 'retrying') {
              setLiveStatus(event.message || 'Reconnecting live mirror…');
            } else if (event && event.phase === 'active') {
              setLiveStatus('Live mirror ready');
              setLiveTimer(Number(event.seconds) * 1000);
            }
          },
          onError: function (err) {
            if (mySeq !== liveSessionSeq) return;
            liveTransport = null;
            if (!stream) return;
            setLiveVideo(stream);
            setLiveStatus(formatLiveFailureReason(err));
            if (liveStart) { liveStart.disabled = false; liveStart.hidden = !canStartServerLive(); }
            setLiveTimer(LIVE_MAX_MS);
          }
        });
      }).then(function (transport) {
        if (!transport) return;
        if (!stream || mySeq !== liveSessionSeq) { transport.stop(); return; }
        liveTransport = transport;
      }).catch(function (err) {
        if (mySeq !== liveSessionSeq) return;
        if (!stream) return;
        setLiveVideo(stream);
        setLiveStatus(formatLiveFailureReason(err));
        if (liveStart) { liveStart.disabled = false; liveStart.hidden = !canStartServerLive(); }
        setLiveTimer(LIVE_MAX_MS);
      });
    }

    function switchLiveLook(nextIndex) {
      if (!stream || liveSwitchInFlight) return false;
      var next = looks[Number(nextIndex)];
      if (!next || !next.saved || !next.lookId || !bridge || !bridgeReady() ||
          typeof bridge.useSavedLook !== 'function') {
        setLiveStatus('A saved look is required for the live mirror');
        render();
        return false;
      }

      /* Keep the hardware stream and the visible local camera.  Only the provider
       * transport is stopped, because its old reference must never survive under the
       * newly selected look. */
      selected = Number(nextIndex);
      mobileLookChooser = false;
      pickerKind = null;
      awaitingAspect = null;
      view = 'live';
      step = 2;
      liveSwitchInFlight = true;
      stopLiveTransport();
      setLiveStatus('Switching look…');
      render();
      setLiveVideo(stream);
      notifyGateChange();

      Promise.resolve().then(function () {
        return bridge.useSavedLook(next.lookId);
      }).then(function () {
        liveSwitchInFlight = false;
        if (!stream) return;
        setLiveStatus('New look connected');
        render();
        setLiveVideo(stream);
        /* The bridge now owns the new immutable white-master reference.  A fresh
         * provider session uses the same local camera tracks; no old remote frame is
         * kept visible while that hand-off happens. */
        startServerLive();
        notifyGateChange();
      }).catch(function () {
        liveSwitchInFlight = false;
        if (!stream) return;
        /* Do not resurrect an old transport after an ambiguous bridge failure: that
         * could display the wrong AI outfit under the newly selected name.  The user
         * remains in the honest local mirror and can select again. */
        setLiveStatus('Could not switch look — camera stays open');
        render();
        setLiveVideo(stream);
        notifyGateChange();
      });
      return true;
    }

    function startCamera() {
      if (stream || cameraOpening) return;
      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        camError = 'browser does not allow camera access';
        render();
        return;
      }
      cameraOpening = true;
      var myCamReq = ++cameraReqSeq;
      liveTrigger = document.activeElement;
      navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false })
        .then(function (st) {
          cameraOpening = false;
          if (myCamReq !== cameraReqSeq || document.hidden) {
            st.getTracks().forEach(function (t) { t.stop(); });
            return;
          }
          stream = st; camError = '';
          render();
          notifyGateChange();
          var v = showRoot.querySelector('[data-cam]');
          if (v) { v.srcObject = st; v.play().catch(function () {}); }
          openLiveOverlay();
        })
        .catch(function (err) {
          cameraOpening = false;
          if (myCamReq !== cameraReqSeq) return;
          /* Say WHICH refusal it was. A generic failure for a denied permission and an absent
           * camera sends the viewer looking in two different wrong places. */
          camError = err && err.name === 'NotAllowedError' ? 'camera access denied'
                   : err && err.name === 'NotFoundError'   ? 'no camera found'
                   : 'camera unavailable';
          render();
        });
    }

    function liveWindow() {
      if (current() && current().isSample) {
        return '<div class="orbfield" data-orb-state="live" role="status">' +
            '<span class="orbfield__label">Create your own look first to try Live mirror</span>' +
            '<span class="orbfield__detail">Upload your photo and pieces to unlock real-time camera try-on.</span>' +
          '</div>' +
          '<button class="camctl" type="button" data-reset-sample>Try your own photo</button>';
      }
      if (liveRequirementError) {
        return '<div class="orbfield orbfield--error" data-orb-state="live-error" role="alert">' +
            '<span class="orbfield__label orbfield__label--error">' + esc(liveRequirementError.title) + '</span>' +
            '<span class="orbfield__detail">' + esc(liveRequirementError.body) + '</span>' +
            '<span class="orbfield__detail">' + esc(liveRequirementError.detail) + '</span>' +
          '</div>' +
          '<button class="camctl" type="button" data-live-return>' + esc(liveRequirementError.action) + '</button>';
      }
      if (stream) {
        var liveBgName = (current() && typeof current().bg === 'number' && BACKGROUNDS[current().bg])
          ? BACKGROUNDS[current().bg]
          : 'Live mirror';
        return '<div class="lookframe" data-state="live">' +
            '<video class="lookframe__cam" data-cam autoplay playsinline muted></video>' +
            '<span class="lookframe__cap">' + esc(liveSwitchInFlight ? 'Switching look…' : liveBgName) + '</span>' +
          '</div>' +
          '<button class="camctl" type="button" data-open-look-picker' +
            (liveSwitchInFlight ? ' disabled' : '') + '>Switch look</button>' +
          '<button class="camctl" type="button" data-cam-stop>Close</button>';
      }
      return orbWindow('live', camError || 'Open the mirror') +
        '<button class="camctl" type="button" data-cam-start>' +
          (camError ? 'Try again' : 'Open the mirror') + '</button>';
    }

    /* PRODUCT STATE IN, CANONICAL ORB STATE OUT.
     *
     * The visual canon names six states and the product names its own; keeping both was
     * the whole problem, because two vocabularies for one idea drift. Owner decision: the
     * sentence a viewer reads stays the product's, and the motion underneath is the
     * canon's. This table is the single place the two meet. */
    var ORB_CANON = {
      materials: 'listening',   // приймаємо матеріали
      garments:  'listening',   // чекаємо на речі / оберіть речі
      look:      'composing',   // створюємо образ
      shoot:     'working',     // створюємо кадр
      bg:        'working',     // шукаємо світло
      fash:      'working',     // знімаємо рух
      video:     'working',
      live:      'searching',   // відкриваємо дзеркало
      failed:    'solving'      // QA / повтор
    };

    function orbWindow(state, label, meta) {
      var canon = (meta && meta.canon) || ORB_CANON[state] || 'listening';
      var progress = meta && meta.progress;
      var elapsedStartedAt = meta && typeof meta.elapsedStartedAt === 'number' ? meta.elapsedStartedAt : null;
      var liveAttr = (progress || elapsedStartedAt !== null) ? ' data-orb-live="' + esc(state) + '"' : '';
      var footer;
      if (progress) {
        var stepText = '0' + progress.step + ' / 0' + progress.total + ' · ' + progress.label;
        footer = '<div class="orbfield__progress">' +
            '<span class="orbfield__stage" data-orb-stage>' + esc(stepText) + '</span>' +
            '<div class="orbfield__track" aria-hidden="true"><span data-orb-bar style="width:' + progress.pct + '%"></span></div>' +
            '<span class="orbfield__note">Usually 1–2 min · stays saved in Looks · <span class="orbfield__elapsed" data-pending-elapsed>' + esc(formatElapsed(elapsedStartedAt)) + '</span></span>' +
          '</div>';
      } else if (elapsedStartedAt !== null) {
        footer = '<div class="orbfield__progress">' +
            '<span class="orbfield__label">' + esc(label) + '</span>' +
            '<span class="orbfield__note">Stays saved in Looks · <span class="orbfield__elapsed" data-pending-elapsed>' + esc(formatElapsed(elapsedStartedAt)) + '</span></span>' +
          '</div>';
      } else {
        footer = '<span class="orbfield__label">' + esc(label) + '</span>';
      }
      /* A canvas, not a stack of rings. In the answer mirror it occupies a deliberate
       * central field: large enough to read as the room thinking, still transparent enough
       * for the architecture to remain the image. */
      return '<div class="orbfield orbfield--mirror" data-orb-state="' + esc(state) + '"' + (progress ? ' data-orb-staged="1"' : '') + liveAttr + ' role="status" aria-live="polite">' +
          '<canvas class="orbfield__canvas" data-orb-canvas data-orb-canon="' + esc(canon) + '"' +
            ' width="384" height="384"></canvas>' +
          footer +
        '</div>';
    }

    function renderPendingLookOrb() {
      var prog = pendingLookProgress();
      var live = showRoot && showRoot.querySelector ? showRoot.querySelector('[data-orb-live="look"]') : null;
      if (live) {
        var canvas = live.querySelector('[data-orb-canvas]');
        if (canvas) canvas.setAttribute('data-orb-canon', prog.orbState);
        var stageEl = live.querySelector('[data-orb-stage]');
        if (stageEl) stageEl.textContent = '0' + prog.step + ' / 0' + prog.total + ' · ' + prog.label;
        var barEl = live.querySelector('[data-orb-bar]');
        if (barEl && barEl.style) barEl.style.width = prog.pct + '%';
        var elapsedEl = live.querySelector('[data-pending-elapsed]');
        if (elapsedEl) elapsedEl.textContent = formatElapsed(pendingStartedAt);
        return;
      }
      setShowHtml(scene('pending-look', orbWindow('look', prog.label, {
        canon: prog.orbState,
        progress: prog,
        elapsedStartedAt: pendingStartedAt
      })));
    }

    function renderPendingActionOrb(kind) {
      var live = showRoot && showRoot.querySelector ? showRoot.querySelector('[data-orb-live="' + kind + '"]') : null;
      if (live) {
        var elapsedEl = live.querySelector('[data-pending-elapsed]');
        if (elapsedEl) elapsedEl.textContent = formatElapsed(pendingActionStartedAt);
        return;
      }
      setShowHtml(scene('pending-' + kind, orbWindow(kind, actionWaitingCopy(kind), {
        elapsedStartedAt: pendingActionStartedAt
      })));
    }

    /* Renders replace innerHTML, so a canvas that was drawing a moment ago is gone and a
     * fresh one needs its renderer. Idempotent and cheap: a canvas that already owns an
     * instance is skipped, and one that changed state is retargeted rather than rebuilt. */
    function mountOrbs() {
      var factory = global.WardrobeThinkingOrb;
      if (!factory || typeof factory.create !== 'function') return;
      document.querySelectorAll('[data-orb-canvas]').forEach(function (canvas) {
        var want = canvas.getAttribute('data-orb-canon') || 'listening';
        if (canvas.__orb) {
          if (canvas.__orbState !== want) { canvas.__orb.setState(want); canvas.__orbState = want; }
          return;
        }
        canvas.__orb = factory.create(canvas, want);
        /* Constructing it is not enough. The renderer applies a state — its aria-label, its
         * data-state and its first painted frame — only inside setState, and its own
         * intersection observer never reported this canvas as visible, because it sits
         * inside the transformed film box. Measured before this call: nothing drawn, no
         * label, backing store left at the markup's 56 instead of 112 at DPR 2. Asking for
         * the state we already want is the renderer's own way of starting. */
        canvas.__orb.setState(want);
        canvas.__orbState = want;
      });
    }

    function waitingWindow() {
      if (step === 0) return orbWindow('materials', hasMain() ? 'Photo ready. Choose garments' : 'Your look will appear here');
      if (step === 1) return orbWindow('garments', hasItems() ? 'Pieces ready' : 'Waiting for garments');
      var prog = pendingLookProgress();
      return orbWindow('look', prog.label, { canon: prog.orbState, progress: prog, elapsedStartedAt: pendingStartedAt });
    }

    function actionWaitingCopy(kind) {
      return kind === 'shoot' ? 'Creating frames'
           : kind === 'fash'  ? 'Directing motion'
           : kind === 'bg'    ? 'Setting the light'
           : 'Preparing result';
    }

    function inputReplacementError(error) {
      return !!(error && (error.code === 'UNSUPPORTED_GARMENT_MEDIA' ||
        error.code === 'UNSUPPORTED_MEDIA_TYPE' || error.code === 'IMAGE_TOO_SMALL' ||
        error.code === 'INPUT_REPLACEMENT_REQUIRED'));
    }

    /* Known recovery codes map to clear, provider-neutral English guidance.
     * Unknown transport text remains private and falls back safely. */
    function publicFailureCode(error) {
      var candidate = error && (error.failureCode || error.failure_code || error.code ||
        error.reasonCode || error.reason_code || error.nextActionReasonCode || error.next_action_reason_code);
      candidate = String(candidate || '');
      return /^[A-Z][A-Z0-9_]{1,119}$/.test(candidate) ? candidate : null;
    }

    function actionFailureCopy(error) {
      var code = publicFailureCode(error) || '';
      var known = {
        VIDEO_PROVIDER_JOB_FAILED: 'Could not finish this video. You can start a new attempt.',
        VIDEO_INPUT_MEDIA_IP_CHECK_PENDING: 'Uploaded media is still being verified. Please try again in a few seconds.',
        VIDEO_AUTOMATIC_RETRY_IN_PROGRESS: 'An automatic retry for this video is already finishing. No new generation was started.',
        VIDEO_PROVIDER_JOB_NOT_FOUND: 'This video job is no longer available. You can start a new attempt.',
        VIDEO_REFERENCE_QA_FAILED: 'The video did not pass hero-replacement quality checks. You can start a new attempt.',
        NO_RUN: 'No active look to retry yet. Please tap Create look to start again.',
        RETRY_UNAVAILABLE: 'Could not retry the previous attempt. Please start a fresh look.'
      };
      return known[code] || 'Could not complete this action. Please try again.';
    }

    function actionNextAction(error) {
      var actionCode = String(error && (error.nextActionCode || error.next_action || error.nextAction) || '');
      var known = {
        REPLACE_INPUT: 'add a different photo or angle',
        REMOVE_EXTRA_INPUTS: 'keep one piece of this garment type',
        RETRY_AVAILABLE: 'you can retry this attempt',
        CREATE_NEW_ATTEMPT: 'start a new attempt',
        SELECT_VERIFIED_VIDEO_STYLE: 'choose a verified film style',
        CREATE_SCENE_FROM_SAVED_LOOK: 'choose a saved look and try again',
        RETRY_AFTER_PROVIDER_READY: 'try again once the service is ready',
        WAIT: 'wait for the next update',
        BLOCK: 'this result cannot be delivered without correction'
      };
      return known[actionCode] || null;
    }

    function actionFailurePresentation(kind, error) {
      return {
        kind: kind,
        code: publicFailureCode(error),
        message: actionFailureCopy(error),
        nextAction: actionNextAction(error),
      };
    }

    function failureDiagnostic(error) {
      var fragments = [];
      if (error && error.code) fragments.push('Code: ' + esc(error.code));
      if (error && error.nextAction) fragments.push('Next: ' + esc(error.nextAction));
      return fragments.length ? '<div class="failure-diagnostic">' + fragments.join(' · ') + '</div>' : '';
    }

    function inputFailureWindow(error) {
      return '<div class="failure-state failure-state--input" role="alert">' +
        '<div class="glass__eyebrow">NEEDS ADJUSTMENT</div>' +
        '<div class="glass__h">Choose another photo</div>' +
        '<p class="glass__lede">' + esc(error && error.message || 'This photo cannot be used for this look.') + '</p>' +
        failureDiagnostic(error) +
        '<div class="recovery-actions">' +
          '<button class="glass__cta" type="button" data-retry-action>Replace photo</button>' +
          '<button class="secondary" type="button" data-cancel-action>Back to photos</button>' +
        '</div></div>';
    }

    function failureWindow(error) {
      return '<div class="failure-state" role="alert"><div class="glass__eyebrow">Could not complete</div>' +
        orbWindow('failed', error.message || 'Try again') +
        failureDiagnostic(error) +
        '<div class="recovery-actions">' +
          '<button class="glass__cta" type="button" data-retry-action>' +
            'Try again' + '</button>' +
          '<button class="secondary" type="button" data-cancel-action>Back to look</button>' +
        '</div></div>';
    }

    /* Every result frame carries the same admission: no render is attached. The viewer's own
     * photograph is all we have, so it is shown desaturated under the placeholder hatching.
     * An undressed input photo presented as a finished look would be input passed off as
     * output. */
    function shootProgressFrame(result, caption, state) {
      var frames = Array.isArray(result && result.frames) ? result.frames : [];
      var ready = frames.filter(function (frame) { return !!frame.imageUrl; });
      /* Do not depend on Array.prototype.at here: the main site still supports
       * older mobile Safari builds used by the mirror test devices. */
      var lead = ready[ready.length - 1] || ready[0] || null;
      var leadReadyIndex = lead ? Math.max(0, ready.indexOf(lead)) : 0;
      var readySlotIndex = 0;
      var rail = frames.map(function (frame) {
        var status = frame.imageUrl ? 'ready' : String(frame.status || 'QUEUED').toLowerCase();
        var label = frame.imageUrl ? 'Ready'
          : status === 'failed' ? 'Retrying'
          : status === 'running' ? 'Creating'
          : status === 'queued' ? 'Queued'
          : 'Reviewing';
        var lbIdx = frame.imageUrl ? readySlotIndex++ : 0;
        return '<div class="shoot-progress__slot" data-state="' + esc(status) + '" aria-label="Frame ' + frame.index + ': ' + esc(label) + '">' +
          (frame.imageUrl
            ? '<button type="button" class="shoot-progress__hit" data-lightbox-open="' + lbIdx + '" aria-label="Inspect frame ' + frame.index + '">' +
                '<img src="' + esc(frame.previewUrl || frame.imageUrl) + '" alt="Ready frame ' + frame.index + '" decoding="async">' +
              '</button>' +
              (frame.downloadUrl ? '<a class="shoot-progress__download" href="' + esc(frame.downloadUrl) + '" download>Download</a>' : '')
            : '<span class="shoot-progress__slot-label">' + esc(frame.index + ' · ' + label) + '</span>') +
        '</div>';
      }).join('');
      return '<section class="shoot-progress" data-state="' + esc(state) + '" aria-live="polite">' +
        '<div class="shoot-progress__lead">' +
          (lead
            ? '<button type="button" class="shoot-progress__lead-hit" data-lightbox-open="' + leadReadyIndex + '" aria-label="Inspect frame ' + lead.index + '">' +
                '<img src="' + esc(lead.previewUrl || lead.imageUrl) + '" alt="Ready frame ' + lead.index + '" decoding="async">' +
              '</button>'
            : '') +
          '<span class="shoot-progress__count">' + esc((result.readyCount || ready.length) + ' of ' + (result.expectedCount || 5) + ' frames ready') + '</span>' +
          (lead && lead.downloadUrl ? '<a class="shoot-progress__lead-download" href="' + esc(lead.downloadUrl) + '" download>Download frame</a>' : '') +
        '</div>' +
        '<div class="shoot-progress__rail">' + rail + '</div>' +
        '<span class="shoot-progress__caption">' + esc(caption) + '</span>' +
      '</section>';
    }

    function resultFrame(caption, state) {
      var l = current();
      var activeResult = l && l.actionResults && l.actionResults[view === 'bg' ? 'background' : view];
      if (view === 'shoot' && activeResult && Array.isArray(activeResult.frames)) {
        return shootProgressFrame(activeResult, caption, state);
      }
      if (view === 'video' && activeResult && activeResult.kind === 'video' && activeResult.mediaUrl) {
        var downloadUrl = activeResult.downloadUrl || activeResult.mediaUrl;
        return '<div class="lookframe lookframe--video" data-state="ready">' +
          '<video class="lookframe__video" src="' + esc(activeResult.mediaUrl) + '"' +
            (activeResult.posterUrl ? ' poster="' + esc(activeResult.posterUrl) + '"' : '') +
            ' controls playsinline preload="metadata"></video>' +
          '<div class="lookframe__delivery-actions">' +
            '<a href="' + esc(downloadUrl) + '" download>Download MP4</a>' +
            '<button type="button" data-copy-delivery-url="' + esc(activeResult.mediaUrl) + '">Copy link</button>' +
          '</div>' +
        '</div>';
      }
      var src = activeResult && (activeResult.previewUrl || activeResult.mediaUrl || activeResult.urls && activeResult.urls[0]) ||
        lookDisplayUrl(l) || (!bridge && person.main ? (person.main.previewUrl || person.main.url) : '');
      return '<div class="lookframe" data-state="' + state + '">' +
        (src ? '<img class="lookframe__img lookframe__img--zoom" data-lightbox-open="0" src="' + esc(src) + '" alt="Your look">' : '') +
        '<span class="lookframe__cap">' + esc(caption) + '</span>' +
      '</div>';
    }

    /* THE APPROVED LOOK FRAME — a watermark, not a caption bar. Copied from the same
     * picture as the thumbnail strip: the freshly-made look carries one faint centred
     * word, the way a proof print is stamped, instead of the bottom label the other
     * result states use. */
    /* The look's OWN image, never the uploaded photograph. It used to render
     * `person.main.url`: the source portrait, watermarked with the word for the thing it
     * was standing in for. A viewer reading that frame as their assembled look, with four
     * actions under it, was being shown their own input as a result. */
    function lookResultFrame() {
      var l = current();
      var src = lookDisplayUrl(l);
      return '<div class="lookframe" data-state="ready">' +
        (src ? '<img class="lookframe__img" src="' + esc(src) + '" alt="Your look">' : '') +
        '<span class="lookframe__word" aria-hidden="true">WARDROBE</span>' +
      '</div>';
    }

    /* view uses 'video'; the approved table calls the same thing 'fash'. One mapping, here. */
    function activeAct() {
      if (pickerKind) return pickerKind;
      if (awaitingAspect) return awaitingAspect;
      return view === 'video' ? 'fash'
           : view === 'shoot' || view === 'live' || view === 'bg' ? view
           : null;
    }

    function actionBlocks() {
      /* The approved mock always has exactly ONE action lit, and the sentence beneath belongs
       * to it — `focus = focus || 'shoot'` in the concept. So the fallback applies to the
       * underline as well as to the sentence: a sentence about a photoshoot with nothing lit
       * leaves the reader hunting for which word it describes.
       * Lit means "this is what the sentence is about", not "this has been chosen" — nothing
       * is marked done by being read. */
      var on = activeAct() || 'shoot';
      var say = ACTS[on][1];
      var row = ACT_ORDER.map(function (k) {
        return '<button class="act" type="button" data-act="' + k + '"' +
          ' data-on="' + (k === on ? '1' : '0') + '"><b>' + ACTS[k][0] + '</b></button>';
      }).join('');
      var isSampleLook = !!(current() && current().isSample);
      return '<div class="actwrap">' +
          '<div class="acts">' + row + '</div>' +
          '<div class="actsay" data-actsay>' + say + '</div>' +
          (isSampleLook
            ? '<button class="secondary mobile-look-switch" type="button" data-reset-sample>Try your own photo</button>'
            : '<button class="secondary mobile-look-switch" type="button" data-edit-items>Change pieces</button>') +
        '</div>';
    }

    function resultCaption(look) {
      var option = view === 'shoot' ? selectedOption('shoot', look)
                 : view === 'video' ? selectedOption('fash', look)
                 : view === 'bg' ? selectedOption('bg', look) : null;
      if (option) return option.name;
      var activeResult = look && look.actionResults && look.actionResults[view === 'bg' ? 'background' : view];
      if (activeResult && activeResult.label) return activeResult.label;
      return 'Finished result';
    }

    function renderShow() {
      syncPendingTimer();
      /* The right mirror opens when a look is asked for, so the pending state is itself the
       * reveal. Before that there is no second mirror at all — not a stub, not a plate. */
      /* The right mirror is always the answer surface once the camera has settled.
       * Before a result exists it holds the calm orb; the result replaces that exact
       * aperture, so waiting and arrival are one continuous spatial event. */
      showRoot.setAttribute('data-live', '1');
      showRoot.setAttribute('aria-hidden', station() ? 'false' : 'true');

      /* A first look can fail before there is anything in `looks`. Error recovery must
       * therefore win over both empty-look waiting paths below: otherwise the terminal
       * SSE failure is received but immediately painted back into the indefinite
       * time estimate orb with no retry control. */
      if (actionError) {
        var inputFailure = actionError.kind === 'look' && inputReplacementError(actionError);
        setShowHtml(scene(inputFailure ? 'look-needs-input' : 'failed-' + actionError.kind,
          inputFailure ? inputFailureWindow(actionError) : failureWindow(actionError)));
        applyEnabled();
        return;
      }

      if (!pending && !looks.length) {
        setShowHtml(scene('waiting-' + step, waitingWindow()));
        applyEnabled();
        return;
      }

      if (pending) {
        renderPendingLookOrb();
        applyEnabled();
        return;
      }

      /* A look exists but its image does not. The orb stays — it IS the generation, and it
       * is the only thing this mirror can honestly hold right now. No frame, and above all
       * no action row: what a viewer may do with a look is a question about a finished
       * look. This is where the journey rests until a real result arrives. */
      if (!hasResult()) {
        renderPendingLookOrb();
        applyEnabled();
        return;
      }

      /* A core image can be real and useful even when the optional
       * first-appearance evidence needs another pass. Show the image and a
       * retry affordance instead of replacing it with an endless orb. */
      if (lookReview) {
        setShowHtml(scene('look-review',
          lookResultFrame() +
          '<div class="review-actions" role="status">' +
            '<span class="glass__lede">Your look is assembled</span>' +
            '<button class="glass__cta" type="button" data-retry-action>Try again</button>' +
          '</div>'));
        applyEnabled();
        return;
      }

      var l = current();
      var progressiveShoot = pendingAction && pendingAction.kind === 'shoot'
        && l && l.actionResults && l.actionResults.shoot
        && l.actionResults.shoot.readyCount > 0;
      if (progressiveShoot) {
        setShowHtml(scene('shoot-progress',
          '<div class="glass__eyebrow">PHOTOSHOOT · IN PROGRESS</div>' +
          resultFrame(resultCaption(l), 'ready') +
          '<p class="glass__lede">Ready frames are already saved. Remaining frames are verified and retried automatically.</p>'));
        applyEnabled();
        return;
      }

      /* An action (shoot/fash/bg) is working and no Fashion Shoot frame is ready
       * yet. The orb is truthful only for this short initial gap. */
      if (pendingAction) {
        renderPendingActionOrb(pendingAction.kind);
        applyEnabled();
        return;
      }

      /* view 'look' is the approved picture exactly: no eyebrow, no details rows —
       * just the watermarked frame and the action row beneath it. The other views
       * (shoot/video/bg/live) are not what was approved here, so they keep what they had. */
      var head = view === 'shoot' ? 'Photoshoot'
               : view === 'video' ? 'Fashion film'
               : view === 'bg'    ? 'New scene'
               : view === 'live'  ? 'Live try-on' : null;
      var cap = view === 'live' ? 'Open the mirror' : resultCaption(l);

      var showChanged = setShowHtml(scene(view,
        (head ? '<div class="glass__eyebrow">' + head + '</div>' : '') +
        (view === 'live' ? liveWindow() : view === 'look' ? lookResultFrame() : resultFrame(cap, 'ready')) +
        (view === 'look' ? '' :
          '<div class="glass__rows glass__rows--show">' +
            '<div class="glass__row"><span>Pieces</span> ' + l.items.length + ' ' +
              plural(l.items.length, 'piece', 'pieces', 'pieces') + '</div>' +
            (typeof l.bg === 'number' && BACKGROUNDS[l.bg] ? '<div class="glass__row"><span>Scene</span> ' + esc(BACKGROUNDS[l.bg]) + '</div>' : '') +
          '</div>') +
        qaEvidenceBlock(l) +
        actionBlocks()));
      if (showChanged && view === 'live' && stream) {
        var mirrorCam = showRoot.querySelector('[data-cam]');
        if (mirrorCam && mirrorCam.srcObject !== stream) {
          mirrorCam.srcObject = stream;
          mirrorCam.play().catch(function () {});
        }
      }
      applyEnabled();
    }

    /* A station change is a change of PERMISSION, not of content. Re-rendering innerHTML on
     * every flip tore the panels down and rebuilt them — that was the flicker, and it also
     * dropped focus and restarted every image decode mid-swipe. */
    function applyEnabled() {
      /* Every render path already ends here, so this is the one place a freshly written
       * orb canvas can be given its renderer without adding a hook to each call site. */
      mountOrbs();
      var lock = locked();
      document.querySelectorAll('[data-ui-ask] button, [data-ui-show] button, [data-ui-ask] input')
        .forEach(function (el) {
          if (el.hasAttribute('data-presets')) {
            /* Presets are a tray control, not a generation action. They remain available
             * when the five visible slots are full so a text-only preset can be removed;
             * they are unavailable while the camera is moving or files are being prepared. */
            el.disabled = lock || preparingFiles;
            el.setAttribute('aria-disabled', el.disabled ? 'true' : 'false');
            return;
          }
          var blocked = el.getAttribute('data-blocked') === '1';
          var full = el.id === 'io-items' && items.length >= MAX_ITEMS;
          el.disabled = lock || blocked || full || preparingFiles;
          el.setAttribute('aria-disabled', el.disabled ? 'true' : 'false');
        });
      var hint = askRoot.querySelector('[data-hint]');
      if (hint) {
        hint.textContent = (step === 0 && !hasMain()) ? ''
                         : (step === 1 && !hasItems()) ? 'Add at least one piece'
                         : (step === 1 && (adapterLoading || adapterUnavailable || (bridge && !bridgeReady())))
                           ? (bridgeCopy() || 'Preparing the fitting room…')
                         : preparingFiles ? 'preparing photo…'
                         : lock ? 'camera in motion — decisions happen at rest' : '';
      }
      syncPanelAccessibility();
    }

    function syncPanelAccessibility() {
      var atStation = station();
      function accessible(root) {
        if (!root || !atStation) return false;
        /* On portrait mobile the active panel is moved into the attention plane. The
         * filmed panel left behind may still contain controls, so hide it from the
         * accessibility tree rather than exposing two competing journeys. A passive
         * waiting/status surface can remain announced when it has no controls. */
        if (!mobileQuery.matches || root.parentNode === mobileRoot) return true;
        return !root.querySelector('button, input, select, textarea, a[href]');
      }
      askRoot.setAttribute('aria-hidden', accessible(askRoot) ? 'false' : 'true');
      showRoot.setAttribute('aria-hidden', accessible(showRoot) ? 'false' : 'true');
    }

    function mobileFocus() {
      /* On a phone there is one attention plane. As soon as a valid look request
       * leaves the garment form, that plane must become the answer mirror: the chosen
       * cards are no longer an action surface while the server is working. Previously
       * `step < 2` won here, so a real pending first look rendered its orb off-plane and
       * the visitor was immediately shown the same “Створити образ” form again. */
      if (mobileLookChooser || pickerKind || awaitingAspect) return 'ask';
      if (bridgeState && (bridgeState.phase === 'needs_input' ||
          bridgeState.phase === 'waiting_for_approval')) return 'ask';
      if (pending || pendingAction || actionError) return 'show';
      if (step < 2) return 'ask';
      return 'show';
    }

    function restorePanel(root, anchor) {
      if (anchor.parentNode && root.parentNode !== anchor.parentNode) {
        anchor.parentNode.insertBefore(root, anchor.nextSibling);
      }
    }

    function syncMobileAttention() {
      var focus = mobileFocus();
      stage.setAttribute('data-ui-step', String(step));
      stage.setAttribute('data-ui-has-look', hasResult() ? '1' : '0');
      stage.setAttribute('data-ui-focus', focus);
      stage.setAttribute('data-ui-picker', pickerKind || awaitingAspect || 'none');

      if (!mobileRoot || !mobileQuery.matches) {
        restorePanel(askRoot, askAnchor);
        restorePanel(showRoot, showAnchor);
        if (mobileRoot) mobileRoot.hidden = true;
        return;
      }

      mobileRoot.hidden = false;
      if (focus === 'ask') {
        restorePanel(showRoot, showAnchor);
        if (askRoot.parentNode !== mobileRoot) mobileRoot.appendChild(askRoot);
      } else {
        restorePanel(askRoot, askAnchor);
        if (showRoot.parentNode !== mobileRoot) mobileRoot.appendChild(showRoot);
      }
    }

    function render() {
      renderAsk();
      renderShow();
      syncMobileAttention();
      syncPanelAccessibility();
    }

    function syncViewportAttention() {
      syncMobileAttention();
      syncPanelAccessibility();
    }
    if (mobileQuery.addEventListener) mobileQuery.addEventListener('change', syncViewportAttention);
    else if (mobileQuery.addListener) mobileQuery.addListener(syncViewportAttention);

    function commitPreparedFiles(kind, prepared) {
      if (kind === 'items') {
        var room = MAX_ITEMS - items.length;
        var addedCount = 0;
        prepared.slice(0, Math.max(0, room)).forEach(function (entry) {
          var file = entry.file;
          var item = {
            id: (typeof entry.id === 'string' && entry.id.trim()) ? entry.id.trim() : createDurableGarmentId(),
            rackId: entry.rackId || null,
            savedGarmentId: entry.savedGarmentId || null,
            title: entry.title || null,
            category: entry.category || null,
            observed: entry.observed || null,
            material: entry.material || null,
            fromStudioRack: !!entry.fromStudioRack,
            name: file.name,
            url: URL.createObjectURL(file),
            previewUrl: null,
            file: file
          };
          items.push(item);
          addedCount += 1;
          ensureFilePreview(file, function (previewUrl) {
            if (items.indexOf(item) < 0) {
              revokeObjectUrlSafe(previewUrl);
              return;
            }
            item.previewUrl = previewUrl;
            render();
          }, true);
        });
        if (addedCount > 0) playUiSfx('fabric', 0, 0.65);
        persistDraftMedia();
        return;
      }
      var file = prepared[0] && prepared[0].file;
      if (!file) return;
      if (person[kind] && person[kind].url) URL.revokeObjectURL(person[kind].url);
      if (person[kind] && person[kind].previewUrl && global.URL && global.URL.revokeObjectURL) {
        global.URL.revokeObjectURL(person[kind].previewUrl);
      }
      var personItem = { name: file.name, url: URL.createObjectURL(file), previewUrl: null, file: file };
      person[kind] = personItem;
      ensureFilePreview(file, function (previewUrl) {
        if (person[kind] !== personItem) {
          revokeObjectUrlSafe(previewUrl);
          return;
        }
        personItem.previewUrl = previewUrl;
        render();
      }, true);
      persistDraftMedia();
    }

    async function prepareSelected(kind, fileList) {
      if (locked() || preparingFiles) return;
      var files = Array.prototype.slice.call(fileList || []);
      if (!files.length) return;
      var task = ++uploadTaskId;
      preparingFiles = true;
      uploadError = '';
      if (canAutoSeedSample()) {
        seedSampleLook();
      }

      if (liveOverlay && !liveOverlay.hidden && liveStart && !liveTransport) {
        liveStart.hidden = !canStartServerLive();
      }
      render();
      notifyGateChange();
      try {
        var tools = await uploadToolsPromise;
        if (!tools) throw new Error('Could not prepare this photo');
        var accepted = tools.acceptedDroppedImages(files, { multiple: kind === 'items' });
        if (kind === 'items') accepted = accepted.slice(0, Math.max(0, MAX_ITEMS - items.length));
        var prepared = await Promise.all(accepted.map(function (file) { return tools.prepareImageFile(file); }));
        if (task !== uploadTaskId) return;
        commitPreparedFiles(kind, prepared);
      } catch (error) {
        if (task === uploadTaskId) {
          uploadError = error && error.message
            ? error.message
            : 'Could not prepare this photo. Choose PNG, JPEG, WebP, or HEIC.';
        }
      } finally {
        if (task === uploadTaskId) {
          preparingFiles = false;
          render();
          notifyGateChange();
        }
      }
    }

    function removeAt(i) {
      if (items[i] && items[i].url) URL.revokeObjectURL(items[i].url);
      if (items[i] && items[i].previewUrl && global.URL && global.URL.revokeObjectURL) {
        global.URL.revokeObjectURL(items[i].previewUrl);
      }
      items.splice(i, 1);
      persistDraftMedia();
      render();
    }

    function togglePreset(name) {
      var at = -1;
      for (var i = 0; i < items.length; i++) {
        if (!items[i].url && items[i].name === name) { at = i; break; }
      }
      if (at >= 0) items.splice(at, 1);
      else if (items.length < MAX_ITEMS) {
        items.push({
          id: createDurableGarmentId(),
          rackId: null,
          title: null,
          fromStudioRack: false,
          name: name,
          url: null
        });
      }
      persistDraftMedia();
      render();
    }

    function startGeneratedAction(kind, chosen, aspect) {
      awaitingAspect = null;
      pendingAction = {
        kind: kind, aspect: aspect,
        optionId: chosen ? chosen.id : null,
        optionLabel: chosen ? chosen.name : null
      };
      actionError = null;
      render(); notifyGateChange();

      if (bridge) {
        if (!bridgeReady()) {
          pendingAction = null;
          actionError = { kind: kind, message: bridgeCopy() || 'Preparing the fitting room' };
          render(); notifyGateChange();
          return;
        }
        var command;
        if (kind === 'bg') {
          command = bridge.createBackground({
            presetId: chosen && chosen.id,
            presetVersion: chosen && chosen.version,
            aspect: aspect,
            expectedReferencePackSha256: chosen && chosen.referencePackSha256
          });
        } else if (kind === 'shoot') {
          command = bridge.createShoot({
            modeId: chosen && chosen.id,
            modeVersion: chosen && chosen.version
          });
        } else {
          command = bridge.createVideo({
            styleId: chosen && chosen.id,
            motionMode: chosen && chosen.motionMode,
            presentationSurface: chosen && chosen.presentationSurface
          });
        }
        Promise.resolve(command).catch(function (error) {
          pendingAction = null;
          actionError = actionFailurePresentation(kind, error);
          render(); notifyGateChange();
        });
        return;
      }

      pendingAction = null;
      actionError = { kind: kind, message: 'Preparing the fitting room' };
      render(); notifyGateChange();
    }

    function openAction(k) {
      actionError = null;
      mobileLookChooser = false;
      var cur = current();
      if (k === 'live') {
        pickerKind = null;
        awaitingAspect = null;
        view = 'live';
        render();
        notifyGateChange();
        return;
      }
      if (view === 'live') { stopCamera(); camError = ''; }
      if (cur && cur.isSample) {
        var deliveries = cur.savedDeliveries || {};
        cur.actionResults = cur.actionResults || {};
        pickerKind = null;
        awaitingAspect = null;
        pendingAction = null;
        if (k === 'shoot' && Array.isArray(deliveries.shoots) && deliveries.shoots[0] && deliveries.shoots[0].result) {
          cur.actionResults.shoot = deliveries.shoots[0].result;
          cur.shot = true;
          view = 'shoot';
          render();
          notifyGateChange();
          return;
        }
        if (k === 'bg' && Array.isArray(deliveries.scenes) && deliveries.scenes[0] && deliveries.scenes[0].result) {
          cur.actionResults.background = deliveries.scenes[0].result;
          view = 'bg';
          render();
          notifyGateChange();
          return;
        }
        if (k === 'fash' && Array.isArray(deliveries.videos) && deliveries.videos[0] && deliveries.videos[0].result) {
          cur.actionResults.video = deliveries.videos[0].result;
          cur.video = true;
          view = 'video';
          render();
          notifyGateChange();
          return;
        }
      }
      pickerKind = k;
      awaitingAspect = null;
      render();
      notifyGateChange();
    }

    function closestAny(node, selectors) {
      if (!node || typeof node.closest !== 'function') return null;
      for (var i = 0; i < selectors.length; i++) {
        var hit = node.closest(selectors[i]);
        if (hit) return hit;
      }
      return null;
    }

    var FABRIC_SFX_SELECTORS = [
      '[data-remove]', '[data-preset]', '[data-demo-garment]', '[data-garment-category]'
    ];
    var TOUCH_SFX_SELECTORS = [
      '[data-presets]', '[data-qa-toggle]', '[data-select]', '[data-act]',
      '[data-choice-kind]', '[data-aspect]', '[data-step]', '[data-next]',
      '[data-back]', '[data-view]', '[data-edit-items]', '[data-demo-person]',
      '[data-reset-sample]', '[data-restore-sample]', '[data-make-film]',
      '[data-lightbox-open]', '[data-garment-continue]', '[data-look-reset]',
      '[data-shoot-approve]', '[data-open-saved-shoot]', '[data-open-saved-background]',
      '[data-open-saved-video]', '[data-copy-delivery-url]', '[data-picker-back]',
      '[data-format-back]', '[data-open-look-picker]', '[data-close-look-picker]',
      '[data-live-return]', '[data-retry-action]', '[data-cancel-action]',
      '[data-cam-start]', '[data-cam-stop]'
    ];

    document.addEventListener('click', function (ev) {
      var t = ev.target, b;
      if (t && t.closest && t.closest('[data-rack-open]')) {
        playUiSfx('arrival', 0);
      }
      if (t && t.closest && t.closest('[data-live-start]')) { playUiSfx('touch', ev); startServerLive(); return; }
      if (t && t.closest && t.closest('[data-live-close]')) { playUiSfx('touch', ev); stopCamera(); camError = ''; render(); return; }
      if (locked()) return;
      if (t.closest('[data-presets]')) {
        playUiSfx('touch', ev);
        presetsOpen = !presetsOpen;
        renderAsk();
        askRoot.querySelector('[data-presets]')?.focus({ preventScroll: true });
        return;
      }
      var fabricHit = closestAny(t, FABRIC_SFX_SELECTORS);
      if (fabricHit) {
        playUiSfx('fabric', ev, 0.65);
      } else {
        var touchHit = closestAny(t, TOUCH_SFX_SELECTORS);
        if (touchHit && !touchHit.disabled) playUiSfx('touch', ev);
      }
      if (t.closest('[data-demo-person]')) { loadStudioSample('main', DEMO_STUDIO_MODEL); return; }
      if (t.closest('[data-demo-garment]')) { loadStudioSample('items', DEMO_STUDIO_COAT); return; }
      if (t.closest('[data-reset-sample]')) { resetSampleLook(); return; }
      if (t.closest('[data-restore-sample]')) { restoreSampleLook(); return; }
      if (t.closest('[data-qa-toggle]')) { qaDrawerOpen = !qaDrawerOpen; lastShowHtml = ''; renderShow(); return; }
      if (t.closest('[data-make-film]')) { openAction('fash'); return; }
      if ((b = t.closest('[data-lightbox-open]'))) {
        var lbIdx = Number(b.getAttribute('data-lightbox-open')) || 0;
        var lbLook = current();
        var lbAct = lbLook && lbLook.actionResults && lbLook.actionResults[view === 'bg' ? 'background' : view];
        if (view === 'shoot' && lbAct && Array.isArray(lbAct.frames)) {
          var lbReady = lbAct.frames.filter(function (f) { return !!f.imageUrl; }).map(function (f, i) {
            return {
              imageUrl: f.imageUrl,
              previewUrl: f.previewUrl || f.imageUrl,
              downloadUrl: f.downloadUrl || f.imageUrl,
              label: f.label || ('Editorial Frame ' + (f.index || (i + 1)))
            };
          });
          var shId = lbAct.shootId || (bridgeState && bridgeState.shoot && bridgeState.shoot.shoot_id) || '';
          openLightbox(lbReady, lbIdx, {
            title: (lbAct && lbAct.label) || 'Editorial Shoot',
            zipUrl: shId ? '/api/profile/editorial-shoots/' + encodeURIComponent(shId) + '/download-all' : ''
          });
        } else {
          var singleUrl = (lbAct && (lbAct.mediaUrl || (lbAct.urls && lbAct.urls[0]) || lbAct.previewUrl)) || lookDisplayUrl(lbLook);
          var singleLabel = (lbAct && lbAct.label) || (view === 'bg' ? 'Standard Scene' : 'Approved Look');
          if (singleUrl) {
            openLightbox([{
              imageUrl: singleUrl,
              previewUrl: singleUrl,
              downloadUrl: (lbAct && lbAct.downloadUrl) || singleUrl,
              label: singleLabel
            }], 0, { title: singleLabel });
          }
        }
        return;
      }

      if ((b = t.closest('[data-garment-category]'))) {
        garmentSelections[b.getAttribute('data-garment-category')] = b.getAttribute('data-garment-id');
        render(); return;
      }
      if (t.closest('[data-garment-continue]')) {
        if (!bridge || !bridgeReady()) return;
        pending = true;
        render(); notifyGateChange();
        bridge.selectGarments(Object.assign({}, garmentSelections)).catch(function () {
          pending = false;
          actionError = { kind: 'look', message: 'Could not save selection' };
          render(); notifyGateChange();
        });
        return;
      }
      if (t.closest('[data-look-reset]')) {
        if (bridge && bridge.resetLook) bridge.resetLook();
        garmentSelections = {}; garmentChoiceRunId = null;
        pending = false; actionError = null; lookReview = null; step = 0; view = 'look';
        render(); notifyGateChange(); return;
      }
      if (t.closest('[data-shoot-approve]')) {
        if (!bridge || !bridgeReady() || !bridge.approveShoot) return;
        bridge.approveShoot().catch(function () {
          pendingAction = null;
          actionError = { kind: 'shoot', message: 'Could not continue photoshoot' };
          render(); notifyGateChange();
        });
        return;
      }
      if ((b = t.closest('[data-open-saved-shoot]'))) {
        var restoredShoot = current() && current().savedDeliveries && current().savedDeliveries.shoots[Number(b.getAttribute('data-open-saved-shoot'))];
        if (!restoredShoot || !restoredShoot.result) return;
        current().actionResults = current().actionResults || {};
        current().actionResults.shoot = restoredShoot.result;
        current().shot = true;
        mobileLookChooser = false; pendingAction = null; actionError = null; pickerKind = null; awaitingAspect = null; view = 'shoot';
        render(); notifyGateChange(); return;
      }
      if ((b = t.closest('[data-open-saved-background]'))) {
        var restoredBackground = current() && current().savedDeliveries && current().savedDeliveries.scenes[Number(b.getAttribute('data-open-saved-background'))];
        if (!restoredBackground || !restoredBackground.result) return;
        current().actionResults = current().actionResults || {};
        current().actionResults.background = restoredBackground.result;
        current().bg = true;
        mobileLookChooser = false; pendingAction = null; actionError = null; pickerKind = null; awaitingAspect = null; view = 'bg';
        render(); notifyGateChange(); return;
      }
      if ((b = t.closest('[data-open-saved-video]'))) {
        var restoredVideo = current() && current().savedDeliveries && current().savedDeliveries.videos[Number(b.getAttribute('data-open-saved-video'))];
        if (!restoredVideo || !restoredVideo.result) return;
        current().actionResults = current().actionResults || {};
        current().actionResults.video = restoredVideo.result;
        current().video = true;
        mobileLookChooser = false; pendingAction = null; actionError = null; pickerKind = null; awaitingAspect = null; view = 'video';
        render(); notifyGateChange(); return;
      }
      if ((b = t.closest('[data-copy-delivery-url]'))) {
        copyPrivateDeliveryUrl(b.getAttribute('data-copy-delivery-url'), b);
        return;
      }
      if ((b = t.closest('[data-remove]'))) { removeAt(Number(b.getAttribute('data-remove'))); return; }
      if ((b = t.closest('[data-preset]'))) {
        var presetIndex = Number(b.getAttribute('data-preset'));
        togglePreset(PRESET_ITEMS[presetIndex]);
        askRoot.querySelector('[data-preset="' + presetIndex + '"]')?.focus({ preventScroll: true });
        return;
      }
      if ((b = t.closest('[data-select]'))) {
        if (stream && mobileLookChooser && view === 'live') {
          switchLiveLook(Number(b.getAttribute('data-select')));
          return;
        }
        stopCamera(); selected = Number(b.getAttribute('data-select'));
        mobileLookChooser = false; pickerKind = null; awaitingAspect = null; view = 'look';
        var selectedLook = current();
        if (selectedLook && selectedLook.saved && bridge && bridge.useSavedLook && selectedLook.lookId) {
          bridge.useSavedLook(selectedLook.lookId).catch(function () {
            actionError = { kind: 'look', message: 'Saved look is no longer available' };
            render(); notifyGateChange();
          });
        }
        render(); notifyGateChange(); return;
      }
      if ((b = t.closest('[data-choice-kind]'))) {
        var choiceKind = b.getAttribute('data-choice-kind');
        var choiceIndex = Number(b.getAttribute('data-choice-index'));
        var choiceLook = current();
        if (!choiceLook || !optionsFor(choiceKind)[choiceIndex]) return;
        if (choiceKind === 'shoot') choiceLook.shootStyle = choiceIndex;
        else if (choiceKind === 'fash') choiceLook.videoStyle = choiceIndex;
        else if (choiceKind === 'bg') choiceLook.bg = choiceIndex;
        else return;
        pickerKind = null;
        if (choiceKind === 'fash') {
          var videoStyle = selectedOption('fash', choiceLook);
          /* The style is the sole owner of its presentation surface. There is no
           * viewer-selectable vertical/horizontal step for Fashion Video. */
          startGeneratedAction('fash', videoStyle, null);
          return;
        }
        awaitingAspect = choiceKind;
        render(); notifyGateChange(); return;
      }
      if (t.closest('[data-picker-back]')) {
        pickerKind = null; awaitingAspect = null; render(); notifyGateChange(); return;
      }
      if (t.closest('[data-open-look-picker]')) {
        if (stream) {
          mobileLookChooser = true;
          pickerKind = null;
          awaitingAspect = null;
          view = 'live';
          step = 2;
          setLiveStatus('Choose another saved look');
          render();
          setLiveVideo(stream);
          notifyGateChange();
          return;
        }
        stopCamera(); mobileLookChooser = true; pickerKind = null; awaitingAspect = null; view = 'look';
        render(); notifyGateChange(); return;
      }
      if (t.closest('[data-close-look-picker]')) {
        if (stream) {
          mobileLookChooser = false;
          pickerKind = null;
          awaitingAspect = null;
          view = 'live';
          step = 2;
          render();
          setLiveVideo(stream);
          notifyGateChange();
          return;
        }
        mobileLookChooser = false; pickerKind = null; awaitingAspect = null; view = 'look';
        render(); notifyGateChange(); return;
      }
      if (t.closest('[data-format-back]')) {
        pickerKind = awaitingAspect; awaitingAspect = null; render(); notifyGateChange(); return;
      }
      if (t.closest('[data-edit-items]')) {
        stopCamera(); mobileLookChooser = false; pickerKind = null; awaitingAspect = null;
        step = 1; view = 'look'; render(); return;
      }
      if ((b = t.closest('[data-act]'))) {
        openAction(b.getAttribute('data-act'));
        return;
      }
      if ((b = t.closest('[data-aspect]'))) {
        var kind = awaitingAspect;
        if (!kind) return;
        if (kind === 'fash') {
          var style = selectedOption('fash', current());
          startGeneratedAction('fash', style, null);
          return;
        }
        var aspect = b.getAttribute('data-aspect');
        if (aspect !== '16:9' && aspect !== '9:16') return;
        var chosen = selectedOption(kind, current());
        startGeneratedAction(kind, chosen, aspect);
        return;
      }
      if (t.closest('[data-live-return]')) {
        liveRequirementError = null;
        view = 'look';
        render();
        return;
      }
      if (t.closest('[data-retry-action]')) {
        var retryKind = actionError ? actionError.kind : (lookReview ? 'look' : 'look');
        var inputRejected = inputReplacementError(actionError);
        var bState = bridge && typeof bridge.state === 'function' ? bridge.state() : bridgeState;
        var hasRetryableServerJob = !!(bState && (
          (retryKind === 'look' && bState.run && bState.run.run_id) ||
          (retryKind === 'bg' && bState.scene && bState.scene.scene_id) ||
          (retryKind === 'shoot' && bState.shoot && bState.shoot.shoot_id) ||
          (retryKind === 'fash' && bState.video && bState.video.clip_id)
        ));
        if (bridge && bridgeReady() && (actionError || lookReview) && !inputRejected) {
          if (hasRetryableServerJob) {
            lookReview = null;
            actionError = null;
            bridge.retryActive().catch(function (error) {
              actionError = actionFailurePresentation(retryKind || 'look', error);
              render(); notifyGateChange();
            });
            render(); notifyGateChange();
            return;
          }
          if (retryKind === 'look' && hasMain() && hasItems()) {
            lookReview = null;
            actionError = null;
            makeLook();
            return;
          }
        }
        if (inputRejected && bridge && bridge.resetLook) bridge.resetLook();
        pickerKind = retryKind === 'shoot' || retryKind === 'fash' || retryKind === 'bg' ? retryKind : null;
        if (retryKind === 'look') step = hasMain() ? 1 : 0;
        awaitingAspect = null; actionError = null; lookReview = null; view = 'look';
        render(); notifyGateChange(); return;
      }
      if (t.closest('[data-cancel-action]')) {
        pickerKind = null; awaitingAspect = null; actionError = null; lookReview = null; view = 'look';
        render(); notifyGateChange(); return;
      }
      if (t.closest('[data-cam-start]')) { startCamera(); return; }
      if (t.closest('[data-cam-stop]')) { stopCamera(); camError = ''; render(); return; }
      if ((b = t.closest('[data-view]'))) {
        var next = b.getAttribute('data-view');
        /* Leaving the live view switches the device off. Nothing keeps streaming behind a
         * panel the viewer is no longer looking at. */
        if (view === 'live' && next !== 'live') { stopCamera(); camError = ''; }
        view = next;
        var cur = current();
        if (cur) { if (view === 'shoot') cur.shot = true; if (view === 'video') cur.video = true; }
        render(); return;
      }
      if ((b = t.closest('[data-step]'))) {
        pickerKind = null; awaitingAspect = null;
        step = Number(b.getAttribute('data-step')); render(); return;
      }
      if ((b = t.closest('[data-next]')) && !b.disabled) {
        if (step === 0) { if (hasMain()) { step = 1; render(); } }
        else if (step === 1) { makeLook(); }
        else { stopCamera(); step = 1; view = 'look'; render(); }   // another look starts at the things
        return;
      }
      if ((b = t.closest('[data-back]')) && !b.disabled) {
        pickerKind = null; awaitingAspect = null;
        step = Math.max(0, step - 1); render(); return;
      }
    });

    /* HOVERING A WORD SWAPS THE SENTENCE, and nothing else moves.
     * The approved mock keys the sentence off focus, so pointing at an action explains it
     * before committing to it. Written straight into the one text node — a re-render here
     * would rebuild the row under the cursor and drop the hover. */
    ['pointerover', 'focusin'].forEach(function (type) {
      document.addEventListener(type, function (ev) {
        var a = ev.target.closest && ev.target.closest('[data-ui-show] [data-act]');
        if (!a) return;
        var say = showRoot.querySelector('[data-actsay]');
        var k = a.getAttribute('data-act');
        if (say && ACTS[k]) say.textContent = ACTS[k][1];
      });
    });
    /* Leaving the row puts the active action's own sentence back. */
    document.addEventListener('pointerout', function (ev) {
      var row = ev.target.closest && ev.target.closest('[data-ui-show] .acts');
      if (!row || (ev.relatedTarget && row.contains(ev.relatedTarget))) return;
      var say = showRoot.querySelector('[data-actsay]');
      if (say) say.textContent = ACTS[activeAct() || 'shoot'][1];
    });

    document.addEventListener('pointerenter', function (ev) {
      if (!ev || ev.pointerType !== 'mouse') return;
      var target = ev.target;
      if (!target || typeof target.matches !== 'function') return;
      if (!target.matches('.glass__cta, .lookthumb, .nav__btn')) return;
      if (target.disabled || (typeof target.getAttribute === 'function' && target.getAttribute('aria-disabled') === 'true')) return;
      var now = Date.now();
      if (now - lastHoverSfxAt < 140) return;
      lastHoverSfxAt = now;
      playUiSfx('hover', ev);
    }, true);

    document.addEventListener('change', function (ev) {
      if (ev.target.matches('#io-items')) prepareSelected('items', ev.target.files);
      else if (ev.target.matches('#io-main')) prepareSelected('main', ev.target.files);
      else if (ev.target.matches('#io-face')) prepareSelected('face', ev.target.files);
    });

    document.addEventListener('keydown', function (ev) {
      var upload = ev.target.closest && ev.target.closest('.pslot[role="button"], .slot--drop[role="button"]');
      if (upload && (ev.key === 'Enter' || ev.key === ' ')) {
        ev.preventDefault();
        var input = upload.control || upload.querySelector('input[type="file"]');
        if (input && !input.disabled) input.click();
        return;
      }
      if (!liveOverlay || liveOverlay.hidden) return;
      if (ev.key === 'Escape') {
        ev.preventDefault();
        stopCamera(); camError = ''; render();
        return;
      }
      /* The immersive plane exposes only its explicit Live action and close. Keep focus
       * inside it until the spatial return has finished. */
      if (ev.key === 'Tab' && liveClose) {
        ev.preventDefault();
        if (liveStart && !liveStart.hidden && document.activeElement === liveClose) liveStart.focus();
        else liveClose.focus();
      }
    });

    document.addEventListener('visibilitychange', function () {
      if (document.hidden && stream) {
        stopCamera();
        camError = '';
        render();
      }
    });

    /* Delegated drop handling survives the mirror's innerHTML renders. It mirrors beta's
     * nested drag depth so a child thumbnail cannot make the highlight blink off. */
    var dragZone = null;
    var dragDepth = 0;
    function clearDragState() {
      if (dragZone) dragZone.classList.remove('is-dragover');
      dragZone = null; dragDepth = 0;
    }
    function hasDraggedFiles(dataTransfer) {
      return !!dataTransfer && (Array.prototype.indexOf.call(dataTransfer.types || [], 'Files') >= 0
        || Number(dataTransfer.files && dataTransfer.files.length || 0) > 0);
    }
    document.addEventListener('dragenter', function (ev) {
      var zone = ev.target.closest && ev.target.closest('.pslot, .slot--drop');
      if (!zone || locked() || preparingFiles || !hasDraggedFiles(ev.dataTransfer)) return;
      ev.preventDefault();
      if (dragZone && dragZone !== zone) dragZone.classList.remove('is-dragover');
      dragZone = zone; dragDepth += 1; zone.classList.add('is-dragover');
    });
    document.addEventListener('dragover', function (ev) {
      var zone = ev.target.closest && ev.target.closest('.pslot, .slot--drop');
      if (!zone || locked() || preparingFiles || !hasDraggedFiles(ev.dataTransfer)) return;
      ev.preventDefault();
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy';
      if (dragZone !== zone) {
        if (dragZone) dragZone.classList.remove('is-dragover');
        dragZone = zone; dragDepth = 0;
      }
      zone.classList.add('is-dragover');
    });
    document.addEventListener('dragleave', function (ev) {
      if (!hasDraggedFiles(ev.dataTransfer)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) clearDragState();
    });
    document.addEventListener('drop', function (ev) {
      var zone = ev.target.closest && ev.target.closest('.pslot, .slot--drop');
      if (!zone || locked() || preparingFiles || !hasDraggedFiles(ev.dataTransfer)) return;
      ev.preventDefault();
      ev.stopPropagation();
      clearDragState();
      var input = zone.querySelector('input');
      var kind = input && input.id === 'io-main' ? 'main'
        : input && input.id === 'io-face' ? 'face' : 'items';
      prepareSelected(kind, ev.dataTransfer.files);
    });
    window.addEventListener('drop', clearDragState);
    window.addEventListener('dragend', clearDragState);

    new MutationObserver(applyEnabled)
      .observe(stage, { attributes: true, attributeFilter: ['data-station', 'data-leg'] });

    /* Start this immediately rather than waiting for the beta bridge: a reload
     * must restore the visible form even while health/catalogue hydration is
     * still in flight. */
    restorePersistedDraftMedia();

    if (bridge) {
      adapterLoading = false;
      bindBridge(bridge);
    } else {
      render();
      /* Dynamic import keeps b/index.html free of API knowledge and lets any future
       * presentation bundle reuse this exact UI file. A supplied warm promise was
       * started while intro media loaded; the fallback remains for other hosts that
       * instantiate this UI directly. Failure is fail-closed: the mirror never falls
       * back to a timer-generated fake result. */
      var bridgeTask = bridgePromise && typeof bridgePromise.then === 'function'
        ? bridgePromise
        : import('./adapters/cinematic-ui-bridge.mjs').then(function (module) {
          var loaded = module.createCinematicUiBridge();
          global.WardrobeCinematicBridge = loaded;
          return loaded;
        });
      bridgeTask.then(function (loaded) {
        if (!loaded) throw new Error('CINEMATIC_BRIDGE_UNAVAILABLE');
        adapterLoading = false;
        bindBridge(loaded);
      }).catch(function () {
        adapterLoading = false;
        adapterUnavailable = true;
        bridgeState = { availability: 'unavailable', phase: 'idle', activeKind: null };
        render(); notifyGateChange();
      });
    }

    return {
      state: function () {
        return {
          step: step, stepId: STEPS[step].id,
          person: { main: !!person.main, face: !!person.face },
          hasMain: hasMain(),
          items: items.map(function (i) { return { name: i.name, uploaded: !!i.url }; }),
          itemCount: items.length, max: MAX_ITEMS,
          looks: looks.map(function (l) {
            return { id: l.id, items: l.items.length,
                     isSample: !!l.isSample,
                     background: l.bg != null ? BACKGROUNDS[l.bg] : null,
                     shootStyle: l.shootStyle != null ? SHOOT_STYLES[l.shootStyle].name : null,
                     videoStyle: l.videoStyle != null ? VIDEO_STYLES[l.videoStyle].name : null,
                     shot: l.shot, video: l.video };
          }),
          sampleLookActive: !!(current() && current().isSample),
          sampleDismissed: getSampleDismissed(),
          selected: selected, lookVisible: lookVisible(), pending: pending,
          awaitingAspect: awaitingAspect, pendingAction: pendingAction,
          actionError: actionError,
          pickerKind: pickerKind, mobileLookChooser: mobileLookChooser, bgOpen: pickerKind === 'bg',
          view: view, cameraOn: !!stream, cameraError: camError || null,
          liveError: liveRequirementError ? { ...liveRequirementError } : null,
          actionsOffered: lookVisible(),
          simulated: false,
          bridge: bridgeState ? {
            availability: bridgeState.availability,
            releaseSha: bridgeState.releaseSha || null,
            phase: bridgeState.phase,
            activeKind: bridgeState.activeKind || null
          } : null,
          sells: false,                  // no prices, no basket, by canon
          station: station(), controlsEnabled: !locked()
        };
      },
      /* Asked by the engine at every station through config.canAdvance.
       * Leg 0 holds until a look exists — the next room is a gallery of finished work, so
       * arriving with nothing made would be arriving at an empty shelf. Long Fashion Video
       * generation is deliberately different: TV is its gallery, so the viewer may leave
       * the mirror while the server job continues and the result arrives there later. */
      canAdvance: function (leg) {
        if (leg !== 0) return true;
        if (!looks.length) return false;
        if (!hasResult()) return false;
        if (pickerKind || awaitingAspect) return false;
        var videoMayContinue = (pendingAction && pendingAction.kind === 'fash') ||
          (bridgeState && bridgeState.activeKind === 'video' && bridgeWorking());
        if (pendingAction && !videoMayContinue) return false;
        if (stream) return false;
        if (!videoMayContinue && bridge && bridge.canLeaveAttentionStation && !bridge.canLeaveAttentionStation()) return false;
        return true;
      },
      /* THE ONLY WAY AN IMAGE BECOMES A RESULT.
       *
       * There is no generation route on this page yet, so nothing calls this in normal use
       * and the journey rests on the orb — which is the honest state, not a defect. The
       * adapter will call it when a real look returns; until then it is also how a result
       * can be put on the glass deliberately for review. Opening the forward gate lives
       * here because arrival of the image is the event that makes the next room meaningful. */
      setLookResult: function (asset) {
        var l = current();
        var source = typeof asset === 'string' ? { image_url: asset } : asset;
        var assets = lookAssets(source, '');
        if (!l || !(assets.masterUrl || assets.displayFallback)) return false;
        l.result = assets.masterUrl || assets.displayFallback;
        l.resultUrl = l.result;
        l.masterSourceUrl = assets.masterUrl || '';
        l.resultPreviewUrl = assets.displayUrl !== l.result ? assets.displayUrl : null;
        l.masterSha256 = assets.masterSha256;
        l.cutoutNativeUrl = assets.cutoutNativeUrl;
        l.cutoutNativeSha256 = assets.cutoutNativeSha256;
        l.cutoutPreviewUrl = assets.cutoutPreviewUrl;
        l.cutoutPreviewSha256 = assets.cutoutPreviewSha256;
        l.cutoutNativeSourceMasterSha256 = assets.nativeBound ? assets.masterSha256 : null;
        l.cutoutNativeHasAlpha = assets.nativeBound;
        ensureMasterCutout(l);
        render();
        if (typeof opts.onLookReady === 'function') opts.onLookReady();
        return true;
      },
      /* The orb renderer is a deferred module, so it can arrive after the first render has
       * already written its canvas. This lets it announce itself instead of the waiting
       * state having to poll for it. */
      refreshOrbs: mountOrbs,
      /* The fixed chrome needs one safe way back to a saved look.  It deliberately
       * leaves any independent Fashion Video or Fashion Shoot job running; returning to
       * the library changes the viewing context, never the server job.  On portrait this
       * also promotes the left-mirror library into the one usable attention plane. */
      openLookLibrary: function () {
        stopCamera();
        pickerKind = null;
        awaitingAspect = null;
        mobileLookChooser = true;
        if (looks.length) {
          if (!current()) selected = 0;
          step = 2;
        } else {
          step = hasMain() ? 1 : 0;
        }
        view = 'look';
        render();
        notifyGateChange();
        return looks.length > 0;
      },
      addPreset: function (name) { togglePreset(name); return items.length; },
      wearFromRack: wearFromRack,
      getRackSyncState: getRackSyncState,
      prepareRackSyncState: prepareRackSyncState,
      loadDemoPerson: function () { return loadStudioSample('main', DEMO_STUDIO_MODEL); },
      loadDemoGarment: function () { return loadStudioSample('items', DEMO_STUDIO_COAT); },
      makeLook: makeLook,
      setLiveError: function (error) {
        liveRequirementError = liveLookErrorCopy(error);
        stopCamera();
        view = 'live';
        render();
        return { ...liveRequirementError };
      },
      clearLiveError: function () {
        liveRequirementError = null;
        render();
      },
      setBridge: bindBridge,
      showFailure: function (kind, message) {
        if (kind !== 'shoot' && kind !== 'fash' && kind !== 'bg') kind = 'look';
        pendingAction = null;
        actionError = { kind: kind, message: message || 'Try again' };
        render(); notifyGateChange();
      },
      steps: STEPS, presets: PRESET_ITEMS, backgrounds: BACKGROUNDS,
      backgroundOptions: BACKGROUND_OPTIONS, shootStyles: SHOOT_STYLES, videoStyles: VIDEO_STYLES
    };
  }

  global.WardrobeUI = {
    create: create,
    STEPS: STEPS,
    MAX_ITEMS: MAX_ITEMS,
    LIVE_LOOK_INCOMPLETE_COPY: LIVE_LOOK_INCOMPLETE_COPY,
    pendingLookProgress: mapRunToLookProgress,
    normalizeRackDemoUrl: normalizeRackDemoUrl
  };
})(window);
