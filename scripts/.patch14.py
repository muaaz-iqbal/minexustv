import sys

def patch_file(p, edits):
    s = open(p, encoding='utf-8').read()
    for old, new, n, label in edits:
        c = s.count(old)
        if c != n:
            print(f'FAIL [{label}] in {p}: count={c} expected={n}\n---OLD---\n{old[:400]}'); sys.exit(1)
        s = s.replace(old, new); print(f'ok {label}')
    open(p, 'w', encoding='utf-8').write(s)

PAIR = """  <!-- AD: {label} -->
  <div class="ad-pair">
    <div class="ad-banner-slot"></div>
    <div class="ad-banner-slot-native"></div>
  </div>

"""

# ============ ads-engine.js: 300x250 + 728x90 formats ============
patch_file('ads-engine.js', [
    ("    _last160x300Key: null,",
     "    _last160x300Key: null,\n    _last300x250Key: null,\n    _last728x90Key: null,",
     1, 'engine state keys'),
    ("""      if (el.classList.contains('ad-banner-slot')) {
        if (!this._lastBannerKey || !this._isOn('adsterraBanners')) return;""",
     """      if (el.classList.contains('ad-banner-slot-300x250')) {
        if (!this._last300x250Key || !this._isOn('adsterraBanners')) return;
        if (el.dataset.bannerKey === this._last300x250Key) return;
        if (!this._canHydrateInlineSlot(el)) return;
        el.dataset.bannerKey = this._last300x250Key;
        this._activeInlineSlots.add(el);
        this.renderBanner(el, this._last300x250Key, 300, 250);
        el.classList.remove('ad-empty'); el.classList.add('ad-banner-visible');
        return;
      }

      if (el.classList.contains('ad-banner-slot-728x90')) {
        if (!this._last728x90Key || !this._isOn('adsterraBanners')) return;
        if (el.dataset.bannerKey === this._last728x90Key) return;
        if (!this._canHydrateInlineSlot(el)) return;
        el.dataset.bannerKey = this._last728x90Key;
        this._activeInlineSlots.add(el);
        this.renderBanner(el, this._last728x90Key, 728, 90);
        el.classList.remove('ad-empty'); el.classList.add('ad-banner-visible');
        return;
      }

      if (el.classList.contains('ad-banner-slot')) {
        if (!this._lastBannerKey || !this._isOn('adsterraBanners')) return;""",
     1, 'engine hydrate 300x250/728x90'),
    ("        document.querySelectorAll('.ad-banner-slot, .ad-banner-slot-160x300').forEach(el => {",
     "        document.querySelectorAll('.ad-banner-slot, .ad-banner-slot-160x300, .ad-banner-slot-300x250, .ad-banner-slot-728x90').forEach(el => {",
     1, 'engine toggle-off hide new'),
    ("        if (this._last160x300Key) this._fillAll160x300Slots(this._last160x300Key);",
     """        if (this._last160x300Key) this._fillAll160x300Slots(this._last160x300Key);
        if (this._last300x250Key) this._fillAll300x250Slots(this._last300x250Key);
        if (this._last728x90Key) this._fillAll728x90Slots(this._last728x90Key);""",
     1, 'engine toggle-on refill new'),
    ("          this._last160x300Key = cfg.key160x300 || null;",
     """          this._last160x300Key = cfg.key160x300 || null;
          this._last300x250Key = cfg.key300x250 || null;
          this._last728x90Key = cfg.key728x90 || null;""",
     1, 'engine read new keys'),
    ("            this._fillAll160x300Slots(this._last160x300Key);",
     """            this._fillAll160x300Slots(this._last160x300Key);
            this._fillAll300x250Slots(this._last300x250Key);
            this._fillAll728x90Slots(this._last728x90Key);""",
     1, 'engine fill new on config'),
    ("""    _observeNewBannerSlots() {""",
     """    _fillAll300x250Slots(key) {
      if (!key || !this._isOn('adsterraBanners')) return;
      document.querySelectorAll('.ad-banner-slot-300x250').forEach(el => {
        if (el.dataset.bannerKey === key) return;
        this._queueSlot(el);
      });
    },

    _fillAll728x90Slots(key) {
      if (!key || !this._isOn('adsterraBanners')) return;
      document.querySelectorAll('.ad-banner-slot-728x90').forEach(el => {
        if (el.dataset.bannerKey === key) return;
        this._queueSlot(el);
      });
    },

    _observeNewBannerSlots() {""",
     1, 'engine fill methods'),
    ("      const selector = '.ad-banner-slot, .ad-banner-slot-native, .ad-banner-slot-160x300';",
     "      const selector = '.ad-banner-slot, .ad-banner-slot-native, .ad-banner-slot-160x300, .ad-banner-slot-300x250, .ad-banner-slot-728x90';",
     1, 'engine observer selector'),
])

# ============ index.html CSS: new formats ============
patch_file('index.html', [
    ("""/* Side-by-side pairing on wider screens (two ad slots placed back to""",
     """/* ===== PREMIUM BOX + LEADERBOARD FORMATS (v10) =====
   300x250 medium box (centered, high engagement) and 728x90 leaderboard
   (desktop only — hidden on phones where it would crop/disturb). Both
   fill from their own Admin keys (key300x250 / key728x90) and stay fully
   hidden — zero empty space — until a key is configured. */
.ad-banner-slot-300x250{
  margin:14px auto;border-radius:16px;overflow:hidden;
  background:linear-gradient(180deg, var(--bg3), var(--bg2));
  border:1px solid var(--border);
  width:min(300px,92vw);min-height:266px;display:none;align-items:center;justify-content:center;
  position:relative;padding-top:16px;
  box-shadow:0 2px 10px rgba(0,0,0,.15);
}
.ad-banner-slot-300x250.ad-banner-visible{ display:flex; }
.ad-banner-slot-300x250::before{
  content:'Sponsored';
  position:absolute;top:5px;left:10px;font-size:9px;font-weight:800;
  color:var(--text3);letter-spacing:.6px;text-transform:uppercase;
  opacity:.65;pointer-events:none;
}
.grid .ad-banner-slot-300x250, .channels-grid .ad-banner-slot-300x250{ grid-column:1/-1; justify-self:center; }

.ad-banner-slot-728x90{
  margin:14px auto;border-radius:16px;overflow:hidden;
  background:linear-gradient(180deg, var(--bg3), var(--bg2));
  border:1px solid var(--border);
  max-width:728px;min-height:106px;display:none;align-items:center;justify-content:center;
  position:relative;padding-top:16px;
  box-shadow:0 2px 10px rgba(0,0,0,.15);
}
.ad-banner-slot-728x90.ad-banner-visible{ display:flex; }
.ad-banner-slot-728x90::before{
  content:'Sponsored';
  position:absolute;top:5px;left:10px;font-size:9px;font-weight:800;
  color:var(--text3);letter-spacing:.6px;text-transform:uppercase;
  opacity:.65;pointer-events:none;
}
@media(max-width:767px){ .ad-banner-slot-728x90{ display:none!important; } }

/* Side-by-side pairing on wider screens (two ad slots placed back to""",
     1, 'index css new formats'),
    (".ad-pair .ad-banner-slot, .ad-pair .ad-banner-slot-native, .ad-pair .ad-banner-slot-160x300{",
     ".ad-pair .ad-banner-slot, .ad-pair .ad-banner-slot-native, .ad-pair .ad-banner-slot-160x300, .ad-pair .ad-banner-slot-300x250, .ad-pair .ad-banner-slot-728x90{",
     1, 'index css pair include'),
    (".ad-banner-slot-160x300{height:316px;min-height:0;overflow:hidden;contain:layout paint}",
     """.ad-banner-slot-160x300{height:316px;min-height:0;overflow:hidden;contain:layout paint}
.ad-banner-slot-300x250{height:266px;min-height:0;overflow:hidden;contain:layout paint}
.ad-banner-slot-728x90{height:106px;min-height:0;overflow:hidden;contain:layout paint}""",
     1, 'index css zero-cls new'),
])

# ============ index.html placements ============
patch_file('index.html', [
    ("  <!-- LIVE TV PREVIEW -->",
     PAIR.format(label="between Top Web Series and Live Channels rows") + "  <!-- LIVE TV PREVIEW -->",
     1, 'home pair series-live'),
    ("  <!-- AD: below Music row, just before the footer -->",
     """  <!-- AD: premium 300x250 box above the footer pair -->
  <div class="ad-banner-slot-300x250"></div>

""" + "  <!-- AD: below Music row, just before the footer -->",
     1, 'home 300x250 above footer pair'),
    ("""    <div class="section-inner" style="margin-top:16px">
      <div id="moviesSearchNote" class="tab-search-note" hidden></div>""",
     """    <!-- AD: desktop leaderboard above Movies grid (phones never see it) -->
    <div class="ad-banner-slot-728x90"></div>
    <div class="section-inner" style="margin-top:16px">
      <div id="moviesSearchNote" class="tab-search-note" hidden></div>""",
     1, 'movies leaderboard'),
    ("""    <div class="section-inner" style="margin-top:16px">
      <div id="seriesSearchNote" class="tab-search-note" hidden></div>""",
     """    <!-- AD: desktop leaderboard above Series grid (phones never see it) -->
    <div class="ad-banner-slot-728x90"></div>
    <div class="section-inner" style="margin-top:16px">
      <div id="seriesSearchNote" class="tab-search-note" hidden></div>""",
     1, 'series leaderboard'),
    ("""  <div class="country-tabs" id="countryTabs">""",
     "  <!-- AD: Live TV header pair -->\n" +
     """  <div class="ad-pair">
    <div class="ad-banner-slot"></div>
    <div class="ad-banner-slot-native"></div>
  </div>
""" + """  <div class="country-tabs" id="countryTabs">""",
     1, 'live header pair'),
    ("""    <div class="calendar-tabs" id="calendarTabs">""",
     """    <!-- AD: Calendar strip -->
    <div class="ad-banner-slot"></div>

""" + """    <div class="calendar-tabs" id="calendarTabs">""",
     1, 'calendar strip'),
    ("""    <p class="actors-sub">Top actors, trending cast updates, regional &amp; global talent, and industry news</p>""",
     """    <p class="actors-sub">Top actors, trending cast updates, regional &amp; global talent, and industry news</p>
    <!-- AD: Actors Hub strip -->
    <div class="ad-banner-slot"></div>""",
     1, 'actors strip'),
    ("""      <div class="mx-leader-breakdown" id="leaderBreakdown" aria-live="polite"></div>""",
     """      <div class="mx-leader-breakdown" id="leaderBreakdown" aria-live="polite"></div>
      <!-- AD: Leaderboard strip -->
      <div class="ad-banner-slot"></div>""",
     1, 'leaderboard strip'),
    ("""    <div class="search-page-results" id="searchPageResults">""",
     """    <!-- AD: Search strip (lazy — only fills when results are on screen) -->
    <div class="ad-banner-slot"></div>

""" + """    <div class="search-page-results" id="searchPageResults">""",
     1, 'search strip'),
    ("""    <div class="mx-isl-controls" aria-label="Ayat display controls">""",
     """    <!-- AD: single subtle banner in Islamic section (kept minimal & respectful) -->
    <div class="ad-banner-slot"></div>
""" + """    <div class="mx-isl-controls" aria-label="Ayat display controls">""",
     1, 'islamic single strip'),
    ("""  <!-- MUSIC CATEGORY PILLS — wired by js/cinema-upgrade.js -->""",
     """  <!-- AD: Music native strip -->
  <div class="ad-banner-slot-native"></div>

""" + """  <!-- MUSIC CATEGORY PILLS — wired by js/cinema-upgrade.js -->""",
     1, 'music native strip'),
    ("""    <p class="actors-sub">YouTube-only feed — trailers, cinema shorts, interviews &amp; entertainment news. Everything plays in the MINEXUS theater (Shorts open in the 9:16 modal).</p>""",
     """    <p class="actors-sub">YouTube-only feed — trailers, cinema shorts, interviews &amp; entertainment news. Everything plays in the MINEXUS theater (Shorts open in the 9:16 modal).</p>
    <!-- AD: Media header pair -->
    <div class="ad-pair">
      <div class="ad-banner-slot"></div>
      <div class="ad-banner-slot-native"></div>
    </div>""",
     1, 'media header pair'),
    ("""  <!-- Live TV Pro Controls Bar -->""",
     """  <!-- AD: below the live video frame, above the controls (never covers video) -->
  <div class="ad-banner-slot"></div>

""" + """  <!-- Live TV Pro Controls Bar -->""",
     1, 'liveplayer strip'),
])

# ============ index.html grid density (tasteful bump) ============
patch_file('index.html', [
    ("function buildRowWithAds(items, size, everyN = 8) {",
     "function buildRowWithAds(items, size, everyN = 6) {",
     1, 'row ads default 6'),
    ("    if ((i + 1) % everyN === 0 && rowAds < 2) {",
     "    if ((i + 1) % everyN === 0 && rowAds < 3) {",
     1, 'row ads cap 3'),
    ("    el.innerHTML = buildRowWithAds(items, 'featured', 8);",
     "    el.innerHTML = buildRowWithAds(items, 'featured', 6);",
     1, 'featured row every 6'),
    ("    liveRow.innerHTML = interleaveAdCards(pieces, 'channel-card-ad', 8);",
     "    liveRow.innerHTML = interleaveAdCards(pieces, 'channel-card-ad', 6);",
     1, 'live row every 6'),
    ("      musicRow.innerHTML = interleaveAdCards(pieces, 'music-card-ad', 8);",
     "      musicRow.innerHTML = interleaveAdCards(pieces, 'music-card-ad', 6);",
     1, 'music row every 6'),
])

# ============ cinema-upgrade.js: cap 10 + selector + theater slot ============
patch_file('js/cinema-upgrade.js', [
    ("  /* ---- Ad density cap: at most 8 visible sponsored slots per page ------- */",
     "  /* ---- Ad density cap: at most 10 visible sponsored slots per page ------ */",
     1, 'cap comment 10'),
    ("    const MAX = 8;",
     "    const MAX = 10;",
     1, 'cap MAX 10'),
    ("        const slots = Array.from(document.querySelectorAll('.ad-banner-slot.ad-banner-visible, .ad-banner-slot-native.ad-banner-visible, .ad-banner-slot-160x300.ad-banner-visible'));",
     "        const slots = Array.from(document.querySelectorAll('.ad-banner-slot.ad-banner-visible, .ad-banner-slot-native.ad-banner-visible, .ad-banner-slot-160x300.ad-banner-visible, .ad-banner-slot-300x250.ad-banner-visible, .ad-banner-slot-728x90.ad-banner-visible'));",
     1, 'cap selector new formats'),
    ("""        <div class="mx-theater-stage" id="mxTheaterStage"></div>
        <div class="mx-theater-foot">""",
     """        <div class="mx-theater-stage" id="mxTheaterStage"></div>
        <div class="ad-banner-slot mx-theater-ad"></div>
        <div class="mx-theater-foot">""",
     1, 'theater ad slot'),
])

# ============ admin.html: 300x250 + 728x90 key fields ============
patch_file('admin.html', [
    ("""          <div class="form-group">
            <label>160x300 Banner — Key</label>
            <input type="text" class="form-control" id="adsterra160x300" placeholder="e.g. a1b2c3d4e5f6...">
          </div>""",
     """          <div class="form-group">
            <label>160x300 Banner — Key</label>
            <input type="text" class="form-control" id="adsterra160x300" placeholder="e.g. a1b2c3d4e5f6...">
          </div>
          <div class="form-group">
            <label>300x250 Box — Key</label>
            <input type="text" class="form-control" id="adsterra300x250" placeholder="e.g. a1b2c3d4e5f6...">
          </div>
          <div class="form-group">
            <label>728x90 Leaderboard — Key</label>
            <input type="text" class="form-control" id="adsterra728x90" placeholder="e.g. a1b2c3d4e5f6...">
          </div>""",
     1, 'admin new fields'),
    ("  adsterra160x300: 'key160x300',",
     "  adsterra160x300: 'key160x300',\n  adsterra300x250: 'key300x250',\n  adsterra728x90: 'key728x90',",
     1, 'admin mapping new keys'),
    ("app_config/adsterra node with only these 6 fields, which is normally",
     "app_config/adsterra node with only these fields, which is normally",
     1, 'admin comment fields'),
])
print('PATCH14 DONE')
