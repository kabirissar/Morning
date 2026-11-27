// Prints JSON {app, bundleId, title, url, err} for the frontmost app.
// argv[0]: "full" (needs Accessibility, reads window title) or "basic" (app only)
// argv[1]: "url" to read the browser tab address (needs Automation permission per browser)
function run(argv) {
  var mode = argv[0] || 'basic';
  var wantUrl = argv[1] === 'url';
  var out = { app: null, bundleId: null, title: null, url: null, err: null };
  try {
    var se = Application('System Events');
    var proc = se.applicationProcesses.whose({ frontmost: true })[0];
    out.app = proc.name();
    try { out.bundleId = proc.bundleIdentifier(); } catch (e) {}
    if (mode === 'full') {
      try {
        var focused = proc.attributes.byName('AXFocusedWindow').value();
        out.title = focused.attributes.byName('AXTitle').value();
      } catch (e) {
        try { if (proc.windows.length > 0) out.title = proc.windows[0].name(); } catch (e2) { out.err = 'title'; }
      }
    }
    var b = out.bundleId || '';
    var chromium = ['com.google.Chrome', 'com.google.Chrome.beta', 'com.google.Chrome.canary', 'com.brave.Browser',
      'com.microsoft.edgemac', 'company.thebrowser.Browser', 'com.vivaldi.Vivaldi', 'com.operasoftware.Opera',
      'org.chromium.Chromium', 'company.thebrowser.dia'];
    if (chromium.indexOf(b) >= 0) {
      try {
        var c = Application(b);
        var win = c.windows[0];
        var mode = '';
        try { mode = win.mode(); } catch (e) {} // Arc and Dia have no "mode"
        if (mode === 'incognito') {
          // Private browsing: record only that the browser was in use, never the page (even when
          // website tracking is off, the window title would name the page).
          out.title = null;
          out.private = true;
        } else if (wantUrl) {
          var tab = win.activeTab;
          out.url = tab.url();
          if (!out.title) out.title = tab.title();
        }
      } catch (e) { out.err = (out.err ? out.err + ',' : '') + 'url'; }
    } else if (wantUrl && (b === 'com.apple.Safari' || b === 'com.apple.SafariTechnologyPreview')) {
      try {
        var s = Application(b);
        out.url = s.documents[0].url();
        if (!out.title) out.title = s.documents[0].name();
      } catch (e) { out.err = (out.err ? out.err + ',' : '') + 'url'; }
    }
  } catch (e) {
    out.err = (out.err ? out.err + ',' : '') + String(e.message || e);
  }
  // Calls happen in windows that may not be in front (e.g. a WhatsApp call while you work in Chrome).
  if (argv[2] === 'calls' && mode === 'full') {
    out.calls = [];
    var CALL_APPS = {
      'WhatsApp': /voice call|video call|calling|ringing/i,
      'zoom.us': /zoom meeting|zoom webinar|^meeting$/i,
      'Microsoft Teams': /\b(meeting|call)\b/i,
      'Slack': /huddle/i,
      'Webex': /meeting/i,
      'FaceTime': /.+/,
      'Phone': /call/i,
    };
    try {
      var se2 = Application('System Events');
      var names = se2.processes.name();
      for (var app in CALL_APPS) {
        if (names.indexOf(app) < 0) continue;
        try {
          var wn = se2.processes.byName(app).windows.name();
          for (var i = 0; i < wn.length; i++) {
            var t = wn[i] || '';
            if (app === 'FaceTime' && (t === 'FaceTime' || !t)) continue;
            if (app === 'Microsoft Teams' && /calendar/i.test(t)) continue;
            if (CALL_APPS[app].test(t)) { out.calls.push({ app: app, title: t }); break; }
          }
        } catch (e) {}
      }
    } catch (e) {}
  }
  return JSON.stringify(out);
}
