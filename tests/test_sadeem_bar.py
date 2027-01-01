#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Automated Test Suite for Sadeem Bar (sadeem-bar@sadeem.os) — Phase 1:
1. metadata.json validity & GNOME 48-51 shell-version compatibility.
2. GSettings schema org.sadeem.bar strict compilation, copy parity, defaults & ranges.
3. GJS ESM syntax check for all JS modules + live GJS execution of barUtils.js
   + lifecycle/cleanup contract checks (enable/disable, addChrome/removeChrome, restore).
4. Sadeem System ("sadeem-system") Settings page integration, CLI --page=bar,
   live Gio.Settings binding & reset button, and 10-language i18n parity.
5. Non-destructive Phase 1 check: dash-to-panel preserved and recipe compiles schemas.
"""

import json
import os
import shutil
import subprocess
import tempfile
import unittest
import xml.etree.ElementTree as ET

import glob
import gi

gi.require_version("Gio", "2.0")
gi.require_version("GLib", "2.0")
from gi.repository import Gio, GLib  # noqa: E402

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
EXT_DIR = os.path.join(
    REPO_ROOT,
    "usr/share/gnome-shell/extensions/sadeem-bar@sadeem.os",
)
SYS_SCHEMA = os.path.join(
    REPO_ROOT,
    "usr/share/glib-2.0/schemas/org.sadeem.bar.gschema.xml",
)
EXT_SCHEMA = os.path.join(EXT_DIR, "schemas/org.sadeem.bar.gschema.xml")
def _gjs_env():
    env = os.environ.copy()
    typelib_paths = ":".join(sorted(glob.glob("/usr/lib64/mutter-*")) + ["/usr/lib64/gnome-shell"])
    env["GI_TYPELIB_PATH"] = typelib_paths + (
        ":" + env["GI_TYPELIB_PATH"] if env.get("GI_TYPELIB_PATH") else ""
    )
    env["LD_LIBRARY_PATH"] = typelib_paths + (
        ":" + env["LD_LIBRARY_PATH"] if env.get("LD_LIBRARY_PATH") else ""
    )
    return env


class TestSadeemBar(unittest.TestCase):
    def test_metadata_and_extension_files(self):
        meta_path = os.path.join(EXT_DIR, "metadata.json")
        self.assertTrue(os.path.isfile(meta_path))
        with open(meta_path, "r", encoding="utf-8") as f:
            meta = json.load(f)

        self.assertEqual(meta.get("uuid"), "sadeem-bar@sadeem.os")
        self.assertEqual(meta.get("settings-schema"), "org.sadeem.bar")
        for ver in ("48", "49", "50", "51"):
            self.assertIn(ver, meta.get("shell-version", []))

        for fname in (
            "extension.js",
            "panelManager.js",
            "barContainer.js",
            "appIcons.js",
            "windowPreviews.js",
            "intellihide.js",
            "barUtils.js",
            "i18n.js",
            "stylesheet.css",
            "schemas/org.sadeem.bar.gschema.xml",
        ):
            self.assertTrue(os.path.isfile(os.path.join(EXT_DIR, fname)), f"Missing {fname}")

    def test_gschema_compilation_defaults_and_choices(self):
        self.assertTrue(os.path.isfile(SYS_SCHEMA))
        self.assertTrue(os.path.isfile(EXT_SCHEMA))
        with open(SYS_SCHEMA, "r", encoding="utf-8") as f1, open(EXT_SCHEMA, "r", encoding="utf-8") as f2:
            sys_xml = f1.read()
            ext_xml = f2.read()
        self.assertEqual(sys_xml, ext_xml, "System and extension schema copies must match verbatim")

        root = ET.fromstring(sys_xml)
        schema_el = root.find("./schema[@id='org.sadeem.bar']")
        self.assertIsNotNone(schema_el)

        res = subprocess.run(
            ["glib-compile-schemas", "--strict", "--dry-run", os.path.dirname(EXT_SCHEMA)],
            capture_output=True,
            text=True,
            timeout=10,
        )
        self.assertEqual(res.returncode, 0, res.stderr)

        with tempfile.TemporaryDirectory(prefix="sadeem_bar_schema_") as tmp:
            tmp_xml = os.path.join(tmp, "org.sadeem.bar.gschema.xml")
            shutil.copyfile(SYS_SCHEMA, tmp_xml)
            comp = subprocess.run(["glib-compile-schemas", "--strict", tmp], capture_output=True, text=True)
            self.assertEqual(comp.returncode, 0, comp.stderr)

            src = Gio.SettingsSchemaSource.new_from_directory(tmp, Gio.SettingsSchemaSource.get_default(), False)
            schema = src.lookup("org.sadeem.bar", True)
            self.assertIsNotNone(schema)
            backend = Gio.memory_settings_backend_new()
            gs = Gio.Settings.new_full(schema, backend, None)

            self.assertEqual(gs.get_string("layout-mode"), "islands")
            self.assertEqual(gs.get_string("position"), "bottom")
            self.assertTrue(gs.get_boolean("floating"))
            self.assertEqual(gs.get_int("floating-margin"), 8)
            self.assertEqual(gs.get_string("corner-radius-preset"), "pill")
            self.assertEqual(gs.get_int("corner-radius-custom"), 14)
            self.assertEqual(gs.get_int("icon-size"), 36)
            self.assertAlmostEqual(gs.get_double("opacity"), 0.88, places=2)
            self.assertEqual(gs.get_string("indicator-style"), "dashes")
            self.assertTrue(gs.get_boolean("show-apps-button"))
            self.assertTrue(gs.get_boolean("show-trash"))
            self.assertFalse(gs.get_boolean("show-desktop"))
            # Phase 2/3 reserved keys
            self.assertEqual(gs.get_string("visibility-mode"), "always")
            self.assertEqual(gs.get_string("click-action"), "cycle-or-minimize")
            self.assertEqual(gs.get_string("middle-click-action"), "new-window")
            self.assertEqual(gs.get_string("scroll-action"), "cycle-windows")
            self.assertTrue(gs.get_boolean("dynamic-opacity"))
            self.assertTrue(gs.get_boolean("window-previews"))
            self.assertFalse(gs.get_boolean("isolate-workspaces"))
            self.assertEqual(gs.get_string("multi-monitor-mode"), "primary")
            self.assertFalse(gs.get_boolean("isolate-monitors"))
            self.assertEqual(gs.get_string("hide-corner-mode"), "none")
            for mode in ("none", "clock", "system-island"):
                self.assertTrue(gs.set_string("hide-corner-mode", mode))
                self.assertEqual(gs.get_string("hide-corner-mode"), mode)

    def test_js_esm_syntax_lifecycle_and_live_bar_utils(self):
        has_gjs = shutil.which("gjs") is not None
        js_files = (
            "extension.js",
            "panelManager.js",
            "barContainer.js",
            "appIcons.js",
            "windowPreviews.js",
            "intellihide.js",
            "barUtils.js",
            "i18n.js",
        )

        for fname in js_files:
            fpath = os.path.join(EXT_DIR, fname)
            with open(fpath, "r", encoding="utf-8") as f:
                code = f.read()
            self.assertNotIn("vertical: true", code, f"Deprecated St.BoxLayout vertical property in {fname}")
            if has_gjs:
                js_lit = json.dumps(fpath)
                parse_cmd = (
                    "const GLib = imports.gi.GLib; "
                    f"const [ok, bytes] = GLib.file_get_contents({js_lit}); "
                    "if (!ok) throw new Error('read failed'); "
                    "Reflect.parse(imports.byteArray.toString(bytes), { target: 'module' });"
                )
                r = subprocess.run(["gjs", "-c", parse_cmd], capture_output=True, text=True, env=_gjs_env(), timeout=10)
                self.assertEqual(r.returncode, 0, f"GJS ESM syntax check failed in {fname}: {r.stderr}")

        with open(os.path.join(EXT_DIR, "extension.js"), "r", encoding="utf-8") as f:
            ext_src = f.read()
        self.assertIn("enable()", ext_src)
        self.assertIn("disable()", ext_src)
        self.assertIn("restore()", ext_src)
        self.assertIn("updateVisualStyle()", ext_src)
        self.assertIn("updateIconSizes()", ext_src)
        self.assertIn("updateIndicators()", ext_src)
        self.assertIn("Main.overview.dash.hide()", ext_src)
        self.assertIn("Main.overview.dash.show()", ext_src)
        self.assertIn("syncIconGeometries", ext_src)
        self.assertIn("updateSystemVisualSpecs", ext_src)
        self.assertIn("IntellihideController", ext_src)
        self.assertIn("visibility-mode", ext_src)
        self.assertIn("dynamic-opacity", ext_src)
        self.assertIn("isolate-workspaces", ext_src)
        self.assertIn("WindowPreviewPopup", ext_src)
        self.assertIn("_reconcileSecondaryBars", ext_src)
        self.assertIn("_destroySecondaryBars", ext_src)
        self.assertIn("multi-monitor-mode", ext_src)
        self.assertIn("isolate-monitors", ext_src)
        self.assertIn("window-previews", ext_src)
        self.assertIn("monitors-changed", ext_src)
        self.assertIn("refreshMonitorIsolation", ext_src)
        mm_block = ext_src.split("connectKey('multi-monitor-mode'", 1)[1].split("connectKey('isolate-monitors'", 1)[0]
        self.assertIn("refreshMonitorIsolation", mm_block)
        self.assertIn("hideTooltip", ext_src)
        self.assertIn("setStartButtonVisible", ext_src)
        self.assertIn("updateOpacityOnly", ext_src)
        show_apps_block = ext_src.split("connectKey('show-apps-button'", 1)[1].split("connectKey('show-trash'", 1)[0]
        self.assertIn("updateLayout()", show_apps_block)

        with open(os.path.join(EXT_DIR, "panelManager.js"), "r", encoding="utf-8") as f:
            pm_src = f.read()
        self.assertIn("dateMenu", pm_src)
        self.assertIn("quickSettings", pm_src)
        self.assertIn("sadeem-menu", pm_src)
        self.assertIn("_leftBox", pm_src)
        self.assertIn("_centerBox", pm_src)
        self.assertIn("classifyPanelKey", pm_src)
        self.assertIn("_collectSnapshotItems", pm_src)
        self.assertIn("_pruneDestroyed", pm_src)
        self.assertIn("a.origIndex - b.origIndex", pm_src)
        self.assertIn("_arrowSide", pm_src)
        self.assertIn("_userArrowSide", pm_src)
        self.assertIn("setStartButtonVisible", pm_src)
        self.assertIn("overrideAnchor", pm_src)
        self.assertIn("savedYAlign", pm_src)
        self.assertIn("savedIndYAlign", pm_src)
        self.assertIn("updateSystemVisualSpecs", pm_src)
        self.assertIn("sadeem-bar-sys-pill", pm_src)
        self.assertIn("sadeem-bar-sys-pill-hover", pm_src)
        self.assertIn("sadeem-bar-sys-pill-active", pm_src)
        self.assertIn("sadeem-bar-start-pill", pm_src)
        self.assertIn("sadeem-bar-start-pill-hover", pm_src)
        self.assertIn("sadeem-bar-start-pill-active", pm_src)
        self.assertIn("_syncPillVisibility", pm_src)
        self.assertIn("indVisSigId", pm_src)
        self.assertIn("_suppressInnerTrackHover", pm_src)
        self.assertIn("savedTrackHoverActors", pm_src)
        self.assertIn("wasHiddenByBar", pm_src)
        self.assertIn("primaryMonitor?.inFullscreen", pm_src)
        self.assertIn("spacing: 6px;", pm_src)
        self.assertIn("_appliedSpecsSig", pm_src)
        self.assertIn("hasOpenMenus", pm_src)
        self.assertIn("Clutter.ActorAlign.CENTER", pm_src)
        self.assertNotIn("updateArrowSide", pm_src)
        self.assertNotIn("setArrowSide", pm_src)
        self.assertNotIn("removeChrome(panelBox)", pm_src)
        self.assertNotIn("addChrome(panelBox", pm_src)
        self.assertIn("affectsStruts", pm_src)
        self.assertIn("GLib.idle_add", pm_src)
        self.assertIn("900 +", pm_src)
        self.assertIn("10000", pm_src)
        self.assertIn("trayExtContainer", pm_src)
        self.assertIn("dateContainer", pm_src)
        self.assertIn("quickSettingsContainer", pm_src)
        self.assertIn("restore()", pm_src)
        self.assertIn("insert_child_at_index", pm_src)

        with open(os.path.join(EXT_DIR, "appIcons.js"), "r", encoding="utf-8") as f:
            ai_src = f.read()
        self.assertIn("import Mtk from 'gi://Mtk'", ai_src)
        self.assertIn("Mtk.Rectangle", ai_src)
        self.assertIn("set_icon_geometry", ai_src)
        self.assertIn("syncIconGeometries", ai_src)
        self.assertIn("_winGeomCache", ai_src)
        self.assertIn("_lastIndSig", ai_src)
        self.assertIn("_indUpdateIdleId", ai_src)
        self.assertIn("normAction === 'new-window'", ai_src)
        self.assertIn("if (this._isolateWorkspaces)", ai_src)
        self.assertIn("moveFavoriteToPos", ai_src)
        self.assertIn("targetPos === srcIdx", ai_src)
        self.assertIn("Main.panel?.menuManager", ai_src)
        self.assertIn("notify::allocation", ai_src)
        self.assertIn("hideTooltip()", ai_src)
        self.assertIn("250", ai_src)
        self.assertIn("window-removed", ai_src)
        self.assertIn("get_user_time", ai_src)
        self.assertIn("Meta.WindowType.NORMAL", ai_src)
        self.assertIn("sadeem-bar-tooltip", ai_src)
        self.assertIn("sadeem-bar-ind-top-pad", ai_src)
        self.assertIn("updateButtonRadii", ai_src)
        self.assertIn("resolveClickAction", ai_src)
        self.assertIn("resolveMiddleClickAction", ai_src)
        self.assertIn("active-workspace-changed", ai_src)
        self.assertIn("isolate-workspaces", ai_src)
        self.assertIn("scroll-event", ai_src)
        self.assertIn("list_actions", ai_src)
        self.assertIn("updateAppsButtonVisibility", ai_src)
        self.assertIn("!this._hasSadeemMenu", ai_src)
        self.assertIn("Main.activateWindow", ai_src)
        self.assertIn("updateIndicators()", ai_src)
        self.assertIn("updateIconSizes()", ai_src)
        self.assertIn("_windowPreviews", ai_src)
        self.assertIn("_monitorIndex", ai_src)
        self.assertIn("_isolateMonitors", ai_src)
        self.assertIn("window-entered-monitor", ai_src)
        self.assertIn("window-left-monitor", ai_src)
        self.assertIn("scheduleShow", ai_src)
        self.assertIn("scheduleHide", ai_src)
        self.assertIn("toggleImmediate", ai_src)
        self.assertIn("hideImmediate", ai_src)
        self.assertIn("_isMonitorIsolationActive", ai_src)
        self.assertIn("wins.length > 0 || isStarting", ai_src)
        self.assertIn("this._settings.get_string('multi-monitor-mode') === 'all'", ai_src)
        self.assertIn("shouldClearWin", ai_src)
        rebuild_block = ai_src.split("_rebuildIcons(appsList", 1)[1].split("updateIndicators()", 1)[0]
        self.assertIn("this._windowPreviews?.hideImmediate?.()", rebuild_block)
        self.assertIn("open-state-changed", ai_src)

        with open(os.path.join(EXT_DIR, "windowPreviews.js"), "r", encoding="utf-8") as f:
            wp_src = f.read()
        self.assertIn("WindowPreviewPopup", wp_src)
        self.assertIn("Clutter.Clone", wp_src)
        self.assertIn("destroy_all_children", wp_src)
        self.assertIn("Pango.EllipsizeMode.END", wp_src)
        self.assertIn("Main.activateWindow", wp_src)
        self.assertIn("computePreviewCloneSize", wp_src)
        self.assertIn("sadeem-bar-preview-popup", wp_src)
        self.assertIn("sadeem-bar-preview-card-focused", wp_src)
        self.assertIn("const card = new St.BoxLayout(", wp_src)
        self.assertIn("closeBtn.contains?.(src)", wp_src)
        self.assertIn("this._currentWindows.filter((w) => w && w !== win)", wp_src)
        self.assertIn("x: targetX,", wp_src)
        self.assertIn("y: targetY,", wp_src)
        self.assertIn("this._cardsBox.ease({", wp_src)
        self.assertIn("_animateHide()", wp_src)
        anim_hide_fn = wp_src.split("_animateHide()", 1)[1].split("scheduleShow(", 1)[0]
        anim_pre, anim_oncomplete = anim_hide_fn.split("onComplete:", 1)
        self.assertNotIn("this._currentWindows = []", anim_pre)
        self.assertIn("this._currentWindows = []", anim_oncomplete)
        self.assertIn("this._activeBtn = null", anim_oncomplete)
        self.assertIn("const delayMs = this._isOpen ? 45 : 260;", wp_src)
        self.assertIn("240", wp_src)
        self.assertIn("get isOpen()", wp_src)
        open_menu_fn = ai_src.split("_openContextMenu(", 1)[1].split("menu.toggle();", 1)[0]
        self.assertIn("this._clearMenus()", open_menu_fn)

        with open(os.path.join(EXT_DIR, "barContainer.js"), "r", encoding="utf-8") as f:
            bc_src = f.read()
        self.assertIn("new St.Bin(", bc_src)
        self.assertIn("this._chrome.set_child(this._rootRow)", bc_src)
        self.assertIn("this._chrome.x_align = Clutter.ActorAlign.FILL;", bc_src)
        self.assertNotIn("this._chrome.x_align = Clutter.ActorAlign.CENTER", bc_src)
        self.assertIn("this._rootRow.x_align = Clutter.ActorAlign.CENTER;", bc_src)
        self.assertNotIn("notify::allocation", bc_src)
        self.assertNotIn("_rootRow?.get_position", bc_src)
        self.assertIn("get_preferred_width(-1)", bc_src)
        self.assertIn("Math.round((c.monWidth - width) / 2)", bc_src)
        self.assertIn("padding: 0 8px;", bc_src)
        self.assertIn("updateOpacityOnly()", bc_src)
        self.assertIn("_lastRegionState", bc_src)
        self.assertIn("_cachedRestingRect", bc_src)
        self.assertIn("queue_relayout()", bc_src)
        self.assertIn("_watchSystemChildVisibility", bc_src)
        self.assertIn("_startHiddenWithAnchor", bc_src)
        self.assertIn("computeSurfaceBorderCss", bc_src)
        self.assertIn("max-width:", bc_src)
        self.assertIn("_sysSep1", bc_src)
        self.assertIn("_sysSep2", bc_src)
        self.assertIn("trayExtContainer", bc_src)
        self.assertIn("dateContainer", bc_src)
        self.assertIn("quickSettingsContainer", bc_src)
        self.assertIn("addChrome", bc_src)
        self.assertIn("removeChrome", bc_src)
        self.assertIn("affectsStruts: initialWantsStruts", bc_src)
        self.assertIn("_applyVisualStyle()", bc_src)
        self.assertIn("_isAlive()", bc_src)
        self.assertIn("_chromeDestroyId", bc_src)
        self.assertIn("this._chrome.connect('destroy'", bc_src)
        self.assertIn("if (!this._isAlive())", bc_src)
        self.assertIn("_getMonitor()", bc_src)
        self.assertIn("_isPrimary", bc_src)
        self.assertIn("_sharedUnredirectRefCount", bc_src)
        self.assertIn("_setUnredirectInhibited", bc_src)
        self.assertIn("global.compositor.disable_unredirect()", bc_src)
        self.assertIn("global.compositor.enable_unredirect()", bc_src)
        self.assertIn("queue_redraw", bc_src)
        vis_fn = bc_src.split("setVisibilityMode(", 1)[1].split("setHiddenState(", 1)[0]
        self.assertIn("_setUnredirectInhibited(false)", vis_fn)
        hide_fn = bc_src.split("setHiddenState(", 1)[1].split("setWindowNear(", 1)[0]
        self.assertIn("_setUnredirectInhibited(true)", hide_fn)
        self.assertIn("_setUnredirectInhibited(false)", hide_fn)
        destroy_fn = bc_src.split("destroy()", 1)[1]
        self.assertIn("_setUnredirectInhibited(false)", destroy_fn)
        self.assertIn("setVisibilityMode", bc_src)
        self.assertIn("setHiddenState", bc_src)
        self.assertIn("setWindowNear", bc_src)
        self.assertIn("getRestingBarRect", bc_src)
        self.assertIn("padding-bottom:", bc_src)
        self.assertIn("padding-top:", bc_src)

        with open(os.path.join(EXT_DIR, "intellihide.js"), "r", encoding="utf-8") as f:
            ih_src = f.read()
        self.assertIn("isWindowMaximized", ih_src)
        self.assertIn("IntellihideController", ih_src)
        self.assertIn("_isAlive()", ih_src)
        self.assertIn("_triggerDestroyId", ih_src)
        self.assertIn("this._trigger.connect('destroy'", ih_src)
        self.assertIn("if (!this._isAlive()", ih_src)
        self.assertIn("monitorIndex", ih_src)
        self.assertIn("this._windowPreviews?.isOpen", ih_src)
        self.assertIn("sadeemBarEdgeTrigger", ih_src)
        self.assertIn("_isPointerInRevealBand", ih_src)
        self.assertIn("Boolean(mon?.inFullscreen)", ih_src)
        self.assertIn("Boolean(mon.inFullscreen)", ih_src)
        self.assertIn("(!this._currentHidden && this._isPointerInRevealBand())", ih_src)
        self.assertIn("if (py < mon.y || py > mon.y + mon.height)", ih_src)
        self.assertIn("in-fullscreen-changed", ih_src)
        self.assertIn("_isPointerInBarZone", ih_src)
        self.assertIn("_pointerPollId", ih_src)
        self.assertIn("_revealedUntilUs", ih_src)
        self.assertIn("global.get_pointer", ih_src)
        self.assertIn("_syncTriggerState", ih_src)
        self.assertIn("_triggerRestoreTimerId", ih_src)
        self.assertIn("200", ih_src)
        self.assertIn("autohide", ih_src)
        self.assertIn("dodge-maximized", ih_src)
        self.assertIn("dodge-active", ih_src)
        self.assertIn("affectsStruts: false", ih_src)
        self.assertIn("300", ih_src)
        self.assertIn("650000", ih_src)
        self.assertIn("150", ih_src)
        self.assertIn("doesRectOverlapBar", ih_src)

        with open(os.path.join(EXT_DIR, "stylesheet.css"), "r", encoding="utf-8") as f:
            css_src = f.read()
        self.assertNotIn("transition-duration: 120ms;", css_src)
        self.assertNotIn("icon-size: 22px;", css_src)
        self.assertNotIn("height: 30px;", css_src)
        self.assertNotIn("min-height: 30px;", css_src)
        self.assertIn(".sadeem-bar-start-slot .sadeem-bar-start-pill", css_src)
        self.assertIn(".sadeem-bar-start-pill-hover", css_src)
        self.assertIn(".sadeem-bar-start-pill-active", css_src)
        self.assertIn(".sadeem-bar-start-slot .panel-button", css_src)
        self.assertIn(".sadeem-bar-system-tray .sadeem-bar-sys-pill", css_src)
        self.assertIn(".sadeem-bar-tray-ext .sadeem-bar-sys-pill", css_src)
        self.assertIn(".sadeem-bar-system-tray .sadeem-bar-sys-pill.sadeem-bar-sys-pill-hover", css_src)
        self.assertIn(".sadeem-bar-system-tray .sadeem-bar-sys-pill.sadeem-bar-sys-pill-active", css_src)
        self.assertIn(".sadeem-bar-island .sadeem-bar-system-tray .sadeem-bar-sys-pill .panel-button", css_src)
        self.assertIn("background-gradient-direction: none;", css_src)
        self.assertIn(".sadeem-bar-qs-slot .panel-button StBoxLayout", css_src)
        self.assertIn(".sadeem-bar-system-tray .panel-status-indicators-box", css_src)
        self.assertIn(".sadeem-bar-system-tray .panel-button.screen-recording-indicator", css_src)
        self.assertIn(".sadeem-bar-system-tray .sadeem-bar-sys-pill .clock", css_src)
        self.assertIn(".sadeem-bar-ind-top-pad", css_src)
        self.assertIn("spacing: 6px;", css_src)
        self.assertIn("transition-duration: 150ms;", css_src)
        self.assertIn("#c01c28", css_src)
        self.assertIn("box-shadow: none;", css_src)
        self.assertIn(".sadeem-bar-dark .sadeem-bar-ind-focused", css_src)
        self.assertIn("#e04f70", css_src)
        self.assertIn(".sadeem-bar-sys-sep", css_src)
        self.assertIn(".sadeem-bar-tooltip", css_src)
        self.assertIn("icon-size: 16px;", css_src)

        if has_gjs:
            utils_uri = "file://" + os.path.abspath(os.path.join(EXT_DIR, "barUtils.js"))
            test_js = f"""
import {{
    computeBarGeometrySpecs,
    computeCornerPeekTranslationX,
    computeCornerRadius,
    computeEdgeMargin,
    computeEffectiveOpacity,
    computeEffectivePosition,
    computeIndicatorSpecs,
    computeInnerButtonRadius,
    computeOuterPadding,
    computePreviewCloneSize,
    computeSurfaceBorderCss,
    doesRectOverlapBar,
    resolveClickAction,
    resolveMiddleClickAction,
}} from '{utils_uri}';

function assert(cond, msg) {{
    if (!cond) throw new Error(msg);
}}

assert(computeEffectivePosition('dock', 'top') === 'bottom', 'dock must force bottom');
assert(computeEffectivePosition('islands', 'top') === 'top', 'islands allows top');
assert(computeEffectivePosition('panel', 'top') === 'top', 'panel allows top');

const padIslands = computeOuterPadding('islands', 'bottom', true, 12);
assert(padIslands.bottom === 12 && padIslands.top === 4 && padIslands.left === 0, 'islands bottom floating padding with 4px inner breath');
const padPanel = computeOuterPadding('panel', 'top', true, 10);
assert(padPanel.top === 10 && padPanel.left === 10 && padPanel.right === 10 && padPanel.bottom === 4, 'panel top floating padding with 4px inner breath');
const padDock = computeOuterPadding('dock', 'top', true, 14);
assert(padDock.bottom === 14 && padDock.top === 4, 'dock forces bottom floating padding');
const padSnap = computeOuterPadding('panel', 'bottom', false, 14);
assert(padSnap.bottom === 0 && padSnap.top === 0 && padSnap.left === 0, 'non-floating padding 0');

const specs = computeBarGeometrySpecs(36, 'pill');
assert(specs.iconSize === 36 && specs.buttonWidth === 48 && specs.buttonHeight === 48 && specs.buttonSize === 48 && specs.barHeight === 54, 'bar geometry specs 36px mismatch');
assert(specs.sysPillHeight === 44 && specs.sysIconSize === 17 && specs.sysFontSize === 13.2, 'system pill specs 36px mismatch');
assert(specs.utilIconSize === 22 && specs.startIconSize === 26 && specs.islandHPad === 12, 'util/start/pad 36px pill mismatch');

const specsSmall = computeBarGeometrySpecs(24, 'gnome');
assert(specsSmall.iconSize === 24 && specsSmall.buttonSize === 36 && specsSmall.barHeight === 44, 'bar geometry specs 24px mismatch');
assert(specsSmall.sysPillHeight === 34 && specsSmall.sysIconSize === 16 && specsSmall.sysFontSize === 12.5, 'system pill specs 24px mismatch');
assert(specsSmall.utilIconSize === 15 && specsSmall.startIconSize === 17 && specsSmall.islandHPad === 8, 'util/start/pad 24px gnome mismatch');

assert(computeInnerButtonRadius('sharp', 14, 'islands', true, 54, 48) === 6, 'inner sharp radius must be 6');
assert(computeInnerButtonRadius('gnome', 14, 'islands', true, 54, 48) === 11, 'inner gnome radius must be 11');
assert(computeInnerButtonRadius('pill', 14, 'islands', true, 54, 48) === 17, 'inner pill radius 48*0.36 must be 17');
assert(computeInnerButtonRadius('custom', 20, 'islands', true, 54, 48) === 16, 'inner custom 20-4 must be 16');

const floatCss = computeSurfaceBorderCss('islands', 'bottom', true, 16, 'rgba(255,255,255,0.08)', 54);
assert(floatCss.includes('border-radius: 16px;') && floatCss.includes('border: 1px solid rgba(255,255,255,0.08);'), 'floating border css mismatch');
const panelBotCss = computeSurfaceBorderCss('panel', 'bottom', false, 18, 'rgba(255,255,255,0.08)', 54);
assert(panelBotCss.includes('border-radius: 0px;') && panelBotCss.includes('border-top: 1px solid') && panelBotCss.includes('border-bottom-width: 0px;'), 'non-floating panel bottom border css mismatch');
const panelTopCss = computeSurfaceBorderCss('panel', 'top', false, 18, 'rgba(255,255,255,0.08)', 54);
assert(panelTopCss.includes('border-radius: 0px;') && panelTopCss.includes('border-bottom: 1px solid') && panelTopCss.includes('border-top-width: 0px;'), 'non-floating panel top border css mismatch');
const islandBotFlat = computeSurfaceBorderCss('islands', 'bottom', false, 999, 'rgba(255,255,255,0.08)', 54);
assert(islandBotFlat.includes('border-radius: 27px 27px 0px 0px;') && islandBotFlat.includes('border-bottom-width: 0px;'), 'non-floating islands bottom flat css mismatch');
const islandTopFlat = computeSurfaceBorderCss('islands', 'top', false, 999, 'rgba(255,255,255,0.08)', 54);
assert(islandTopFlat.includes('border-radius: 0px 0px 27px 27px;') && islandTopFlat.includes('border-top-width: 0px;'), 'non-floating islands top flat css mismatch');

assert(computeCornerRadius('sharp', 14, 'islands', 54) === 0, 'sharp must be 0');
assert(computeCornerRadius('gnome', 14, 'islands', 54) === 16, 'gnome must be 16');
assert(computeCornerRadius('pill', 14, 'islands', 54) === 27, 'pill islands 54 must be 27');
assert(computeCornerRadius('pill', 14, 'panel', 54) === 18, 'pill panel must be 18');
assert(computeCornerRadius('custom', 20, 'islands', 54) === 20, 'custom must return 20');
assert(computeCornerRadius('custom', 99, 'islands', 54) === 32, 'custom must clamp at 32');

assert(computeEdgeMargin(false, 12) === 0, 'non-floating margin must be 0');
assert(computeEdgeMargin(true, 10) === 10, 'floating margin must be 10');

const dashes = computeIndicatorSpecs('dashes', 3, true);
assert(dashes.length === 3 && dashes[0].kind === 'dash-wide' && dashes[1].kind === 'dash-short', 'dashes mismatch');
const dots = computeIndicatorSpecs('dot', 6, true);
assert(dots.length === 4 && dots[0].kind === 'dot', 'dot max 4 mismatch');
const line = computeIndicatorSpecs('line', 2, true);
assert(line.length === 1 && line[0].kind === 'line', 'line mismatch');

// Phase 2 pure helpers
assert(Math.abs(computeEffectiveOpacity(0.70, true, true) - 0.96) < 0.001, 'dynamic opacity must bump near windows');
assert(Math.abs(computeEffectiveOpacity(0.98, true, true) - 0.98) < 0.001, 'dynamic opacity must preserve higher base');
assert(Math.abs(computeEffectiveOpacity(0.70, false, true) - 0.70) < 0.001, 'disabled dynamic opacity must keep base');
assert(Math.abs(computeEffectiveOpacity(0.70, true, false) - 0.70) < 0.001, 'no nearby window must keep base');

const barBox = {{ x: 0, y: 1020, width: 1920, height: 60 }};
assert(doesRectOverlapBar({{ x: 100, y: 980, width: 500, height: 45 }}, barBox, 0) === true, 'overlapping rect true');
assert(doesRectOverlapBar({{ x: 100, y: 100, width: 500, height: 800 }}, barBox, 0) === false, 'distant rect false');
assert(doesRectOverlapBar({{ x: 100, y: 100, width: 500, height: 916 }}, barBox, 6) === true, 'margin near rect true');

assert(resolveClickAction('cycle-or-minimize', 0, false) === 'launch', '0 windows always launches');
assert(resolveClickAction('cycle-or-minimize', 1, true) === 'minimize', 'focused single minimizes');
assert(resolveClickAction('cycle-or-minimize', 2, true) === 'cycle', 'focused multi cycles');
assert(resolveClickAction('cycle-or-minimize', 2, false) === 'activate', 'unfocused activates');
assert(resolveClickAction('cycle', 1, true) === 'cycle', 'cycle never minimizes');
assert(resolveClickAction('minimize', 2, true) === 'minimize', 'minimize mode minimizes focused');
assert(resolveClickAction('overview', 2, false) === 'overview', 'overview mode multi triggers overview');
assert(resolveClickAction('previews', 0, false) === 'launch', 'previews with 0 windows launches');
assert(resolveClickAction('previews', 1, false) === 'activate', 'previews unfocused single activates');
assert(resolveClickAction('previews', 1, true) === 'previews', 'previews focused single opens previews');
assert(resolveClickAction('previews', 2, false) === 'previews', 'previews multi opens previews');

const p169 = computePreviewCloneSize(1920, 1080, 220, 132);
assert(p169.width === 220 && p169.height === 124, '16:9 clone should fit width 220x124');
const pSq = computePreviewCloneSize(1000, 1000, 220, 132);
assert(pSq.width === 132 && pSq.height === 132, '1:1 clone should fit height 132x132');
const pZero = computePreviewCloneSize(0, 0, 220, 132);
assert(pZero.width === 220 && pZero.height === 132, 'invalid size fallback returns max bounds');

assert(resolveMiddleClickAction('new-window', 0) === 'new-window', 'middle click new-window');
assert(resolveMiddleClickAction('close', 2) === 'close', 'middle click close with windows');
assert(resolveMiddleClickAction('close', 0) === 'none', 'middle click close without windows is none');
assert(resolveMiddleClickAction('none', 2) === 'none', 'middle click none');

// v1.1.0 corner peek translation helper
assert(computeCornerPeekTranslationX({{ layoutMode: 'islands', isRtl: false, monWidth: 1920, rowWidth: 720, edgeGap: 8 }}) === 592, 'LTR islands corner translation');
assert(computeCornerPeekTranslationX({{ layoutMode: 'islands', isRtl: true, monWidth: 1920, rowWidth: 720, edgeGap: 8 }}) === -592, 'RTL islands corner translation');
assert(computeCornerPeekTranslationX({{ layoutMode: 'panel', isRtl: true, monWidth: 1920, rowWidth: 1904, edgeGap: 8 }}) === 0, 'panel corner translation must stay 0');
assert(computeCornerPeekTranslationX({{ layoutMode: 'dock', isRtl: false, monWidth: 1920, rowWidth: 400, edgeGap: 8 }}) === 0, 'dock corner translation must stay 0');
print('BAR_UTILS_GJS_OK');
"""
            with tempfile.NamedTemporaryFile("w", suffix=".js", encoding="utf-8", delete=False) as tf:
                tf.write(test_js)
                tpath = tf.name
            try:
                res = subprocess.run(["gjs", "-m", tpath], capture_output=True, text=True, env=_gjs_env(), timeout=10)
                self.assertEqual(res.returncode, 0, res.stderr)
                self.assertIn("BAR_UTILS_GJS_OK", res.stdout)
            finally:
                if os.path.exists(tpath):
                    os.unlink(tpath)


    def test_v101_hitbox_startup_and_gnome51_css_fixes(self):
        import re

        with open(os.path.join(EXT_DIR, "extension.js"), "r", encoding="utf-8") as f:
            ext_src = f.read()
        with open(os.path.join(EXT_DIR, "barContainer.js"), "r", encoding="utf-8") as f:
            bc_src = f.read()
        with open(os.path.join(EXT_DIR, "panelManager.js"), "r", encoding="utf-8") as f:
            pm_src = f.read()
        with open(os.path.join(EXT_DIR, "intellihide.js"), "r", encoding="utf-8") as f:
            ih_src = f.read()
        with open(os.path.join(EXT_DIR, "appIcons.js"), "r", encoding="utf-8") as f:
            ai_src = f.read()
        with open(os.path.join(EXT_DIR, "windowPreviews.js"), "r", encoding="utf-8") as f:
            wp_src = f.read()
        with open(os.path.join(EXT_DIR, "stylesheet.css"), "r", encoding="utf-8") as f:
            css_src = f.read()

        # 1. Full system pill hitbox on clickable button + disabled edge trigger when bar is visible
        self.assertIn("sadeem-bar-sys-btn", pm_src)
        self.assertIn("Clutter.ActorAlign.FILL", pm_src)
        self.assertIn("y_expand = true", pm_src)
        self.assertIn(".sadeem-bar-sys-btn", css_src)
        self.assertRegex(
            css_src,
            r"\.sadeem-bar-system-tray\s+\.sadeem-bar-sys-pill\s*\{[^}]*padding:\s*0;",
        )
        self.assertIn("this._trigger.visible = false;", ih_src)
        self.assertIn("this._trigger.visible = true;", ih_src)
        self.assertIn("_isPointerAtTriggerEdge()", ih_src)
        self.assertIn("!this._currentHidden && (appsH || sysH)", ih_src)

        # 2. No unlock flicker or maximized window resize: affectsStruts starts false for non-'always', synchronous hide
        self.assertIn("const initialWantsStruts = this._visibilityMode === 'always';", bc_src)
        self.assertIn("affectsStruts: initialWantsStruts", bc_src)
        self.assertIn("setHiddenState(hidden, immediate = false)", bc_src)
        self.assertIn("deferInitialEval: true", ext_src)
        self.assertIn("if (!deferInitialEval)", ih_src)
        self.assertIn("this._barContainer?.setHiddenState?.(shouldHide, immediateTransition)", ih_src)

        # 3. Immediate synchronous dash + panelBox hide at top of enable()
        enable_idx = ext_src.index("enable()")
        bar_ctor_idx = ext_src.index("new BarContainer(", enable_idx)
        pre_bar_block = ext_src[enable_idx:bar_ctor_idx]
        self.assertIn("Main.overview.dash.hide()", pre_bar_block)
        self.assertIn("this._panelManager.hidePanelImmediate(", pre_bar_block)

        # 4. GNOME 51 valid St.ButtonMask.PRIMARY & single-value box-shadow (no multi-value commas)
        for src in (ext_src, bc_src, pm_src, ih_src, ai_src, wp_src):
            self.assertNotIn("St.ButtonMask.ONE", src)
        self.assertIn("St.ButtonMask.PRIMARY", ai_src)
        self.assertIn("St.ButtonMask.PRIMARY", wp_src)

        for prop_val in re.findall(r"box-shadow:\s*([^;'\"`]+)", css_src + "\n" + bc_src):
            # Ignore alpha commas inside rgba(...)
            stripped = re.sub(r"rgba?\([^)]*\)", "COLOR", prop_val)
            self.assertNotIn(",", stripped, f"Multi-value comma box-shadow unsupported in St CSS: {prop_val}")

    def test_v105_wave2_fixes(self):
        import re

        with open(os.path.join(EXT_DIR, "extension.js"), "r", encoding="utf-8") as f:
            ext_src = f.read()
        with open(os.path.join(EXT_DIR, "panelManager.js"), "r", encoding="utf-8") as f:
            pm_src = f.read()
        with open(os.path.join(EXT_DIR, "appIcons.js"), "r", encoding="utf-8") as f:
            ai_src = f.read()
        with open(os.path.join(EXT_DIR, "barContainer.js"), "r", encoding="utf-8") as f:
            bc_src = f.read()
        with open(os.path.join(EXT_DIR, "windowPreviews.js"), "r", encoding="utf-8") as f:
            wp_src = f.read()
        with open(os.path.join(EXT_DIR, "intellihide.js"), "r", encoding="utf-8") as f:
            ih_src = f.read()

        # 1. Menu open calls _onMenuStateChanged before _syncOpenMenuPosition + deferred reposition timer cleanup
        open_state_block = pm_src.split("item.ind.menu.connect('open-state-changed'", 1)[1].split("if (rec.group === 'start')", 1)[0]
        self.assertLess(
            open_state_block.index("this._onMenuStateChanged("),
            open_state_block.index("this._syncOpenMenuPosition(rec)"),
        )
        self.assertIn("repositionTimeoutId", pm_src)
        self.assertIn("_isActorOrAncestorSliding", pm_src)
        disconnect_block = pm_src.split("_disconnectRecordSignals(rec)", 1)[1].split("_pruneDestroyed()", 1)[0]
        self.assertIn("rec.repositionTimeoutId", disconnect_block)

        # 2. AppIconsBar context menu idle leak guard + _clearMenus() before clearing _menuDestroyIdleIds
        ctx_open_block = ai_src.split("menu.connect('open-state-changed'", 1)[1].split("const titleItem", 1)[0]
        self.assertGreaterEqual(ctx_open_block.count("if (this._destroyed)"), 2)
        destroy_block = ai_src.split("destroy()", 1)[1]
        self.assertLess(
            destroy_block.index("this._clearMenus()"),
            destroy_block.index("this._menuDestroyIdleIds.clear()"),
        )

        # 3. Stable window order for cycling (3+ windows), strict switch-workspace scroll, and !btn.mapped check
        self.assertIn("get_stable_sequence", ai_src)
        self.assertIn("_getStableAppWindows", ai_src)
        self.assertIn("!btn.mapped", ai_src)
        self.assertIn("scrollAction === 'cycle-windows'", ai_src)
        self.assertIn("this._settings.get_string('scroll-action') !== 'switch-workspace'", bc_src)

        # 4. WindowPreviewPopup destroyed _activeBtn guard + unmanaged window signals
        self.assertIn("_isActiveBtnHovered", wp_src)
        self.assertIn("!this._activeBtn.is_destroyed?.()", wp_src)
        self.assertIn("win.connect('unmanaged'", wp_src)
        self.assertIn("_clearWinSignals", wp_src)

        # 5. isWindowMaximized strict H|V mask, reveal band X bounds, monitors-changed ordering, BarContainer signal disconnect
        max_fn = ih_src.split("export function isWindowMaximized", 1)[1].split("export class IntellihideController", 1)[0]
        self.assertIn("(flags & both) === both", max_fn)
        band_fn = ih_src.split("_isPointerInRevealBand()", 1)[1].split("_isPointerInBarZone()", 1)[0]
        self.assertIn("barRect.x - 48", band_fn)
        self.assertIn("barRect.x + barRect.width + 48", band_fn)
        # Preserve v1.0.3 / v1.0.4 intellihide & panelBox safeguards
        self.assertIn("panelBox.opacity = 0;", pm_src)
        self.assertIn("reactive: true,", ih_src)
        self.assertIn("track_hover: true,", ih_src)
        self.assertIn("_isPointerAtTriggerEdge()", ih_src)
        self.assertIn("!this._currentHidden && (appsH || sysH)", ih_src)
        # No competing monitors-changed handlers in barContainer.js or intellihide.js
        self.assertNotIn("monitors-changed", bc_src)
        self.assertNotIn("monitors-changed", ih_src)
        mon_block = ext_src.split("connect('monitors-changed'", 1)[1].split("this._layoutSignals.push", 1)[0]
        self.assertLess(mon_block.index("_monitorIndex = nextPrimaryIdx"), mon_block.index("this._syncStructure()"))
        # BarContainer chrome destroy disconnects _signals
        chrome_destroy_block = bc_src.split("this._chrome.connect('destroy'", 1)[1].split("_hasVisibleChildren", 1)[0]
        self.assertIn("this._disconnectAllSignals()", chrome_destroy_block)

        # Spec changelog headers must start with '* ' (never '- ')
        with open(os.path.join(REPO_ROOT, "sadeem-bar.spec"), "r", encoding="utf-8") as f:
            spec = f.read()
        changelog = spec.split("%changelog", 1)[1]
        for line in changelog.splitlines():
            if re.match(r"^[-*]\s+(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+", line):
                self.assertTrue(line.startswith("* "), f"Invalid %changelog header prefix: {line}")

    def test_v110_aero_peek_and_corner_peek_mode(self):
        with open(os.path.join(EXT_DIR, "extension.js"), "r", encoding="utf-8") as f:
            ext_src = f.read()
        with open(os.path.join(EXT_DIR, "barContainer.js"), "r", encoding="utf-8") as f:
            bc_src = f.read()
        with open(os.path.join(EXT_DIR, "windowPreviews.js"), "r", encoding="utf-8") as f:
            wp_src = f.read()
        with open(os.path.join(EXT_DIR, "intellihide.js"), "r", encoding="utf-8") as f:
            ih_src = f.read()

        # 1. Aero Peek in windowPreviews.js: ~180ms hover Clutter.Clone above windows and below popup & bar
        self.assertIn("_scheduleAeroPeek", wp_src)
        self.assertIn("_showAeroPeek", wp_src)
        self.assertIn("_clearAeroPeek", wp_src)
        self.assertIn("_cancelAeroPeek", wp_src)
        self.assertIn("GLib.timeout_add(GLib.PRIORITY_DEFAULT, 180", wp_src)
        self.assertIn("sadeemBarAeroPeekOverlay", wp_src)
        self.assertIn("sadeem-bar-peek-dim", wp_src)
        self.assertIn("set_child_above_sibling(this._peekOverlay, global.window_group)", wp_src)
        self.assertIn("set_child_below_sibling(this._peekOverlay, barActor)", wp_src)
        self.assertIn("set_child_below_sibling(this._peekOverlay, this._popup)", wp_src)
        # Ensure hover peek never activates or restacks the underlying MetaWindow
        peek_fn = wp_src.split("_showAeroPeek(win)", 1)[1].split("_scheduleAeroPeek(card, win)", 1)[0]
        self.assertNotIn("activateWindow", peek_fn)
        self.assertNotIn(".raise(", peek_fn)
        # Ensure all cleanup paths call _cancelAeroPeek
        for hook in ("_removeWindowAndRefresh", "_closeWindowAndUpdate", "_animateHide", "hideImmediate"):
            self.assertIn("_cancelAeroPeek", wp_src.split(f"    {hook}(", 1)[1][:220])
        self.assertIn("this._peekOverlay.destroy()", wp_src)

        # 2. Corner-peek mode in barContainer.js, intellihide.js, and extension.js
        self.assertIn("connectKey('hide-corner-mode'", ext_src)
        self.assertIn("setHideCornerMode", bc_src)
        self.assertIn("setFullscreen", bc_src)
        self.assertIn("getCornerPeekScreenRect", bc_src)
        self.assertIn("computeCornerPeekTranslationX", bc_src)
        self.assertIn("if (this._inFullscreen || !this._isPrimary || this._visibilityMode === 'always')", bc_src)
        # setHiddenState must never churn affectsStruts
        hidden_fn = bc_src.split("setHiddenState(hidden, immediate = false)", 1)[1].split("setWindowNear", 1)[0]
        self.assertNotIn("affectsStruts", hidden_fn)
        # Intellihide preserves _barHovered guard and fullscreen propagation
        self.assertIn("!this._currentHidden && (appsH || sysH)", ih_src)
        self.assertIn("this._barContainer?.setFullscreen?.(inFullscreen)", ih_src)
        self.assertIn("getCornerPeekScreenRect", ih_src)

    def test_v111_no_edge_oscillation_outside_islands(self):
        with open(os.path.join(EXT_DIR, "intellihide.js"), "r", encoding="utf-8") as f:
            ih_src = f.read()

        # Verify _isPointerAtTriggerEdge keeps bar visible when !_currentHidden even outside island X bounds
        on_hover_block = ih_src.split("const onHoverChanged = () => {", 1)[1].split("this._connectObj(this._trigger", 1)[0]
        self.assertIn("this._isPointerAtTriggerEdge()", on_hover_block)
        self.assertIn("(!this._currentHidden && (appsH || sysH)) || (!this._currentHidden && atTriggerEdge)", on_hover_block)

        eval_block = ih_src.split("_evaluate(allowHideNow = false", 1)[1].split("if (isWindowNear !== this._currentNear)", 1)[0]
        self.assertIn("this._isPointerAtTriggerEdge()", eval_block)
        self.assertIn("(!this._currentHidden && (appsH || sysH)) || (!this._currentHidden && atTriggerEdge)", eval_block)
        self.assertIn("(!this._currentHidden && this._isPointerInRevealBand()) ||", eval_block)
        self.assertIn("(!this._currentHidden && atTriggerEdge)", eval_block)
        # Preserve _trigger reactive: true, track_hover: true and visible toggling
        self.assertIn("reactive: true,", ih_src)
        self.assertIn("track_hover: true,", ih_src)
        self.assertIn("this._trigger.visible = false;", ih_src)
        self.assertIn("this._trigger.visible = true;", ih_src)

        with open(os.path.join(REPO_ROOT, "sadeem-bar.spec"), "r", encoding="utf-8") as f:
            self.assertIn("1.1.1-1", f.read())

    def test_spec_and_license(self):
        with open(os.path.join(REPO_ROOT, "sadeem-bar.spec"), "r", encoding="utf-8") as f:
            spec = f.read()
        for tok in ("GPL-3.0-or-later", "Requires:       gnome-shell", "glib-compile-schemas --strict", "%license LICENSE"):
            self.assertIn(tok, spec)
        with open(os.path.join(REPO_ROOT, "LICENSE"), "r", encoding="utf-8") as f:
            self.assertIn("Version 3, 29 June 2007", f.read())



    def test_v117_startup_dash_and_overview_suppression_guards(self):
        from pathlib import Path
        ext_src = (Path(__file__).resolve().parent.parent / "usr/share/gnome-shell/extensions/sadeem-bar@sadeem.os/extension.js").read_text(encoding="utf-8")
        self.assertIn("dash.remove_all_transitions?.()", ext_src)
        self.assertIn("dash.set_height?.(0)", ext_src)
        self.assertIn("notify::opacity", ext_src)
        self.assertIn("controls?._stateAdjustment?.set_value?.(0)", ext_src)
        self.assertIn("Main.overview.dash.set_height?.(-1)", ext_src)
        self.assertIn("_origRunStartupAnimation", ext_src)
        self.assertNotIn("Main.overview.Main.overview", ext_src)
        self.assertIn("Main.sessionMode.hasOverview = false", ext_src)
        self.assertIn("_startupHideIdleId", ext_src)



    def test_v120_idle_poll_gating_and_clock_idle_tracking(self):
        from pathlib import Path
        ext = Path(__file__).resolve().parent.parent / "usr/share/gnome-shell/extensions/sadeem-bar@sadeem.os"
        ih_src = (ext / "intellihide.js").read_text(encoding="utf-8")
        bc_src = (ext / "barContainer.js").read_text(encoding="utf-8")
        pm_src = (ext / "panelManager.js").read_text(encoding="utf-8")
        self.assertIn("visMode !== 'always' && !this._currentHidden && windowWantsHide", ih_src)
        self.assertIn("this._clockPeekIdleId = GLib.idle_add", bc_src)
        self.assertIn("GLib.source_remove(this._clockPeekIdleId)", bc_src)
        self.assertIn("menu._arrowAlignment = 0.0;", pm_src)
        self.assertIn("rec.key === 'sadeem-menu' ? 0.0 : 0.5", pm_src)

    def test_v123_top_trigger_resync_corner_clock_click_and_hotcorners(self):
        from pathlib import Path
        ext = Path(__file__).resolve().parent.parent / "usr/share/gnome-shell/extensions/sadeem-bar@sadeem.os"
        ih_src = (ext / "intellihide.js").read_text(encoding="utf-8")
        bc_src = (ext / "barContainer.js").read_text(encoding="utf-8")
        pm_src = (ext / "panelManager.js").read_text(encoding="utf-8")

        # 1. Trigger resyncs on position/layout/corner changes even when already hidden & visible
        self.assertIn("forceTriggerSync = false", ih_src)
        self.assertIn("this._evaluate(immediate, true);", ih_src)
        self.assertIn("forceTriggerSync || (!this._triggerRestoreTimerId && !this._trigger?.visible)", ih_src)
        self.assertIn("Main.layoutManager?._queueUpdateRegions?.();", ih_src)

        # 2. Corner clock / system-island click keeps hidden bar in corner without unhiding; fullscreen menu doesn't unhide bar
        self.assertIn("hasOpenMenusRequiringReveal", pm_src)
        self.assertIn("isRecordCornerVisible", pm_src)
        self.assertIn("isRecordFullscreenMenu", pm_src)
        self.assertIn("sadeem-menu-fullscreen", pm_src)
        self.assertIn("_hasAncestorTranslationX", pm_src)
        self.assertIn("this._syncHotCorners(this._position === 'top')", pm_src)
        self.assertIn("this._syncHotCorners(false)", pm_src)

        # 3. Clock shrink callback re-syncs trigger width & preserves resting full row width
        self.assertIn("setOnCornerPeekSettled", bc_src)
        self.assertIn("get activeCornerPeekMode()", bc_src)
        self.assertIn("_lastFullRowWidth", bc_src)
        self.assertIn("_cancelClockPeekIdle", bc_src)

    def test_v124_dock_top_panel_restore_and_no_gnome_apps_button(self):
        from pathlib import Path
        ext = Path(__file__).resolve().parent.parent / "usr/share/gnome-shell/extensions/sadeem-bar@sadeem.os"
        ext_src = (ext / "extension.js").read_text(encoding="utf-8")
        pm_src = (ext / "panelManager.js").read_text(encoding="utf-8")
        ai_src = (ext / "appIcons.js").read_text(encoding="utf-8")

        # 1. extension.js captures origPanelVisible BEFORE early pb.hide() and passes it to hidePanelImmediate
        self.assertIn("const origPanelVisible =", ext_src)
        self.assertIn("this._panelManager.hidePanelImmediate(initLayoutMode, origPanelVisible);", ext_src)
        self.assertLess(ext_src.index("const origPanelVisible ="), ext_src.index("pb.hide()"))

        # 2. panelManager.restore() always restores top panelBox (height, opacity, show(), affectsStruts) and re-inserts actors before restoring styles/menus
        restore_fn = pm_src.split("    restore() {", 1)[1]
        self.assertIn("panelBox.show();", restore_fn)
        self.assertIn("panelBox.set_height(-1);", restore_fn)
        self.assertIn("panelBox.opacity = 255;", restore_fn)
        self.assertLess(
            restore_fn.index("origParent.insert_child_at_index(rec.actor, idx);"),
            restore_fn.index("this._restoreMenuArrowSide(rec.ind, rec.savedMenu);"),
        )

        # 3. hasSadeemMenu & appIcons.updateAppsButtonVisibility check Main.panel.statusArea['sadeem-menu'] so GNOME 9-dots button stays hidden in Dock mode
        self.assertIn("Main.panel?.statusArea?.['sadeem-menu']", pm_src)
        self.assertIn("Main.panel?.statusArea?.['sadeem-menu']", ai_src)

    def test_i18n_eighteen_languages_rtl_and_packaging(self):
        import re
        from pathlib import Path

        ext = Path(EXT_DIR)
        i18n_path = ext / "i18n.js"
        self.assertTrue(i18n_path.is_file(), "i18n.js missing in sadeem-bar")

        spec_src = (Path(REPO_ROOT) / "sadeem-bar.spec").read_text(encoding="utf-8")
        self.assertIn("i18n.js", spec_src, "sadeem-bar.spec must package i18n.js")

        used_keys = set()
        for js_file in sorted(ext.glob("*.js")):
            src = js_file.read_text(encoding="utf-8")
            self.assertNotIn("isArabicUi", src, f"Hardcoded isArabicUi() must be removed from {js_file.name}")
            if js_file.name != "i18n.js":
                used_keys.update(re.findall(r"I18n\.t\(\s*['\"]([a-zA-Z0-9_]+)['\"]", src))
        self.assertTrue(
            {"apps", "trash", "show_desktop", "new_window", "pin_to_bar", "unpin", "close", "minimized"}.issubset(used_keys),
            f"Expected core i18n keys in sadeem-bar code, got: {sorted(used_keys)}",
        )

        if shutil.which("gjs") is None:
            return

        # 1. Direct gjs -m execution of i18n.js
        direct = subprocess.run(["gjs", "-m", str(i18n_path)], capture_output=True, text=True, env=_gjs_env(), timeout=10)
        self.assertEqual(direct.returncode, 0, f"gjs -m i18n.js failed: {direct.stderr}")

        # 2. Full 18-language parity, key equality, RTL & mapping checks in live GJS
        i18n_uri = "file://" + os.path.abspath(str(i18n_path))
        used_keys_json = json.dumps(sorted(used_keys))
        script = f"""
import * as I18n from '{i18n_uri}';

const expectedLangs = [
    'en', 'ar', 'fr', 'es', 'de', 'tr', 'ru', 'pt', 'it', 'zh',
    'hi', 'ur', 'ms', 'id', 'fa', 'ps', 'uz', 'tk',
];
if (I18n.SUPPORTED_LANGUAGES.length !== 18)
    throw new Error('Expected 18 languages, got ' + I18n.SUPPORTED_LANGUAGES.length);
for (const lang of expectedLangs) {{
    if (!I18n.SUPPORTED_LANGUAGES.includes(lang) || !I18n.STRINGS[lang])
        throw new Error('Missing language: ' + lang);
}}
const enKeys = Object.keys(I18n.STRINGS.en).sort();
const usedKeys = {used_keys_json};
for (const uk of usedKeys) {{
    if (!enKeys.includes(uk))
        throw new Error('Used key missing from en: ' + uk);
}}
for (const lang of expectedLangs) {{
    const lKeys = Object.keys(I18n.STRINGS[lang]).sort();
    if (JSON.stringify(lKeys) !== JSON.stringify(enKeys))
        throw new Error(`Key parity mismatch in ${{lang}}`);
    for (const k of enKeys) {{
        const val = I18n.STRINGS[lang][k];
        if (typeof val !== 'string' || !val.trim())
            throw new Error(`Empty value for ${{lang}}.${{k}}`);
    }}
}}
for (const rtl of ['ar', 'ur', 'fa', 'ps', 'he', 'prs', 'fa_AF', 'ps_AF.UTF-8', 'ur_PK']) {{
    if (!I18n.isRtl(rtl))
        throw new Error('Expected isRtl=true for ' + rtl);
}}
for (const ltr of ['en', 'fr', 'es', 'de', 'tr', 'ru', 'pt', 'it', 'zh', 'hi', 'ms', 'id', 'uz', 'tk']) {{
    if (I18n.isRtl(ltr))
        throw new Error('Expected isRtl=false for ' + ltr);
}}
if (I18n.t('show_desktop', 'prs') !== I18n.STRINGS.fa.show_desktop)
    throw new Error('prs must map to fa in t()');
if (I18n.t('show_desktop', 'fa_AF') !== I18n.STRINGS.fa.show_desktop)
    throw new Error('fa_AF must map to fa in t()');
print('BAR_I18N_18_OK:' + enKeys.length);
"""
        with tempfile.NamedTemporaryFile("w", suffix=".js", encoding="utf-8", delete=False) as tf:
            tf.write(script)
            tpath = tf.name
        try:
            res = subprocess.run(["gjs", "-m", tpath], capture_output=True, text=True, env=_gjs_env(), timeout=10)
            self.assertEqual(res.returncode, 0, res.stderr + "\n" + res.stdout)
            self.assertIn("BAR_I18N_18_OK:", res.stdout)
        finally:
            if os.path.exists(tpath):
                os.unlink(tpath)

        # 3. Environment variable resolution: LC_ALL, LC_MESSAGES, LANGUAGE, LANG, prs/fa_AF -> fa, fallback en
        env_cases = [
            ({"LC_ALL": "prs_AF.UTF-8"}, "fa", True),
            ({"LC_ALL": "fa_AF.UTF-8"}, "fa", True),
            ({"LC_ALL": "ps_AF.UTF-8"}, "ps", True),
            ({"LC_ALL": "ur_PK.UTF-8"}, "ur", True),
            ({"LC_ALL": "ar_SA.UTF-8"}, "ar", True),
            ({"LC_MESSAGES": "uz_UZ@latin"}, "uz", False),
            ({"LANGUAGE": "ja:prs:en", "LANG": "en_US.UTF-8"}, "fa", True),
            ({"LANG": "tk_TM.UTF-8"}, "tk", False),
            ({"LC_ALL": "xx_ZZ.UTF-8"}, "en", False),
            ({"LC_ALL": "C"}, "en", False),
        ]
        probe = f"""
import * as I18n from '{i18n_uri}';
print(JSON.stringify({{ lang: I18n.getLang(), rtl: I18n.isRtl(), label: I18n.t('show_desktop') }}));
"""
        with tempfile.NamedTemporaryFile("w", suffix=".js", encoding="utf-8", delete=False) as tf:
            tf.write(probe)
            ppath = tf.name
        try:
            for overrides, exp_lang, exp_rtl in env_cases:
                env = _gjs_env()
                for k in ("LC_ALL", "LC_MESSAGES", "LANGUAGE", "LANG"):
                    env.pop(k, None)
                env.update(overrides)
                r = subprocess.run(["gjs", "-m", ppath], capture_output=True, text=True, env=env, timeout=10)
                self.assertEqual(r.returncode, 0, f"Env case {overrides} failed: {r.stderr}")
                out = json.loads(r.stdout.strip().splitlines()[-1])
                self.assertEqual(out["lang"], exp_lang, f"Env {overrides} got {out}")
                self.assertEqual(out["rtl"], exp_rtl, f"Env {overrides} RTL mismatch: {out}")
                self.assertTrue(bool(out["label"].strip()))
        finally:
            if os.path.exists(ppath):
                os.unlink(ppath)

    def test_adaptive_apps_overflow_keeps_system_island_on_screen(self):
        utils_uri = "file://" + os.path.abspath(os.path.join(EXT_DIR, "barUtils.js"))
        script = f"""
import * as U from '{utils_uri}';

if (typeof U.computeAdaptiveAppsFit !== 'function')
    throw new Error('computeAdaptiveAppsFit missing from barUtils.js');

const assertFit = (label, params, check) => {{
    const res = U.computeAdaptiveAppsFit(params);
    if (!res || typeof res.effectiveIconSize !== 'number')
        throw new Error(label + ': invalid result ' + JSON.stringify(res));
    if (res.totalRowWidth > params.monWidth)
        throw new Error(label + ': overflowed monitor width! totalRowWidth=' + res.totalRowWidth + ' > ' + params.monWidth);
    if (res.visibleCount + res.overflowCount !== params.appCount)
        throw new Error(label + ': count mismatch ' + JSON.stringify(res));
    if (res.effectiveIconSize < (params.minIconSize ?? 24) || res.effectiveIconSize > params.requestedIconSize)
        throw new Error(label + ': icon size out of bounds ' + JSON.stringify(res));
    check(res);
}};

// 1. Normal desktop (1920x1080, 6 apps at 36px): no shrink, no overflow
assertFit('normal-1920', {{
    monWidth: 1920, layoutMode: 'islands', floating: true, floatingMargin: 8,
    cornerPreset: 'pill', requestedIconSize: 36, appCount: 6,
    systemWidth: 280, fixedAppsChromeWidth: 130,
}}, (r) => {{
    if (r.effectiveIconSize !== 36 || r.visibleCount !== 6 || r.overflowCount !== 0)
        throw new Error('normal-1920 should not shrink or overflow: ' + JSON.stringify(r));
}});

// 2. Audit case: 1280x800, 14 apps at max icon size 56px -> shrinks, keeps all 14 + system island on screen
assertFit('1280-14-max', {{
    monWidth: 1280, layoutMode: 'islands', floating: true, floatingMargin: 8,
    cornerPreset: 'pill', requestedIconSize: 56, appCount: 14,
    systemWidth: 280, fixedAppsChromeWidth: 130,
}}, (r) => {{
    if (r.effectiveIconSize >= 56 || r.effectiveIconSize < 24)
        throw new Error('1280-14-max should shrink below 56px: ' + JSON.stringify(r));
    if (r.visibleCount !== 14 || r.overflowCount !== 0)
        throw new Error('1280-14-max should still fit all 14 after shrinking: ' + JSON.stringify(r));
}});

// 3. Audit case: 1280x800, 30 apps in islands & panel -> shrinks to 24px + overflow button, system stays on screen
for (const mode of ['islands', 'panel']) {{
    assertFit('1280-30-' + mode, {{
        monWidth: 1280, layoutMode: mode, floating: true, floatingMargin: 8,
        cornerPreset: 'pill', requestedIconSize: 36, appCount: 30,
        systemWidth: 280, fixedAppsChromeWidth: 130,
    }}, (r) => {{
        if (r.effectiveIconSize !== 24)
            throw new Error('1280-30-' + mode + ' should shrink to 24px: ' + JSON.stringify(r));
        if (r.overflowCount <= 0 || r.visibleCount <= 0)
            throw new Error('1280-30-' + mode + ' should overflow cleanly: ' + JSON.stringify(r));
    }});
}}

// 4. Audit case: 1024x600, 12 apps at 36px & 25 apps at 56px -> system stays on screen
assertFit('1024-12-default', {{
    monWidth: 1024, layoutMode: 'islands', floating: true, floatingMargin: 8,
    cornerPreset: 'pill', requestedIconSize: 36, appCount: 12,
    systemWidth: 280, fixedAppsChromeWidth: 130,
}}, (r) => {{
    if (r.effectiveIconSize >= 36)
        throw new Error('1024-12-default should shrink to keep system island visible: ' + JSON.stringify(r));
}});

assertFit('1024-25-max', {{
    monWidth: 1024, layoutMode: 'panel', floating: false, floatingMargin: 0,
    cornerPreset: 'pill', requestedIconSize: 56, appCount: 25,
    systemWidth: 280, fixedAppsChromeWidth: 130,
}}, (r) => {{
    if (r.effectiveIconSize !== 24 || r.overflowCount <= 0)
        throw new Error('1024-25-max should shrink to 24px and overflow: ' + JSON.stringify(r));
}});

// 5. Audit case: Dock mode with 30 apps at 56px on 1280x800 -> shrinks & overflows, never clips off-screen
assertFit('dock-1280-30', {{
    monWidth: 1280, layoutMode: 'dock', floating: true, floatingMargin: 8,
    cornerPreset: 'pill', requestedIconSize: 56, appCount: 30,
    systemWidth: 0, fixedAppsChromeWidth: 90,
}}, (r) => {{
    if (r.effectiveIconSize !== 24 || r.overflowCount <= 0)
        throw new Error('dock-1280-30 should shrink to 24px and overflow: ' + JSON.stringify(r));
}});

print('OVERFLOW_FIT_OK');
"""
        with tempfile.NamedTemporaryFile("w", suffix=".js", encoding="utf-8", delete=False) as tf:
            tf.write(script)
            tpath = tf.name
        try:
            res = subprocess.run(["gjs", "-m", tpath], capture_output=True, text=True, env=_gjs_env(), timeout=10)
            self.assertEqual(res.returncode, 0, res.stderr + "\n" + res.stdout)
            self.assertIn("OVERFLOW_FIT_OK", res.stdout)
        finally:
            if os.path.exists(tpath):
                os.unlink(tpath)

        with open(os.path.join(EXT_DIR, "appIcons.js"), "r", encoding="utf-8") as f:
            app_js = f.read()
        self.assertIn("computeAdaptiveAppsFit", app_js)
        self.assertIn("reconcileOverflow", app_js)
        self.assertIn("_overflowBtn", app_js)
        self.assertIn("_openOverflowMenu", app_js)
        self.assertIn("I18n.t('more_apps')", app_js)

    def test_phase_d1_unified_motion_keyed_icons_and_bg_layers(self):
        motion_path = os.path.join(EXT_DIR, "motion.js")
        self.assertTrue(os.path.isfile(motion_path), "motion.js must exist in sadeem-bar")

        with open(os.path.join(REPO_ROOT, "sadeem-bar.spec"), "r", encoding="utf-8") as f:
            self.assertIn("motion.js", f.read(), "sadeem-bar.spec must package motion.js")

        with open(os.path.join(EXT_DIR, "appIcons.js"), "r", encoding="utf-8") as f:
            ai_src = f.read()
        rebuild_fn = ai_src.split("_rebuildIcons(appsList", 1)[1].split("updateIndicators()", 1)[0]
        self.assertNotIn("destroy_all_children", rebuild_fn, "_rebuildIcons must use keyed reconciliation, not destroy_all_children")
        for tok in (
            "Motion.reconcileKeyedList",
            "Motion.animateIconAdd",
            "Motion.animateIconRemove",
            "Motion.computeFlipDeltas",
            "Motion.animateMorph",
            "beginAppsIslandWidthMorph",
            "commitAppsIslandWidthMorph",
            "_entryMap",
            "_exitingEntries",
        ):
            self.assertIn(tok, rebuild_fn, f"Missing keyed motion token {tok} in _rebuildIcons")

        with open(os.path.join(EXT_DIR, "barContainer.js"), "r", encoding="utf-8") as f:
            bc_src = f.read()
        for tok in (
            "import * as Motion from './motion.js'",
            "_appsBgLayer",
            "_systemBgLayer",
            "beginAppsIslandWidthMorph",
            "commitAppsIslandWidthMorph",
            "Motion.animateShow",
            "Motion.animateHide",
            "Motion.animateMorph",
            "Motion.animateSurfaceWidthMorph",
            "_modeCrossfadeClone",
        ):
            self.assertIn(tok, bc_src, f"Missing barContainer motion token {tok}")
        self.assertNotIn("this._systemIsland.ease({\n                opacity: 0", bc_src)

        if shutil.which("gjs") is None:
            return

        # GJS ESM syntax check for motion.js
        js_lit = json.dumps(motion_path)
        parse_cmd = (
            "const GLib = imports.gi.GLib; "
            f"const [ok, bytes] = GLib.file_get_contents({js_lit}); "
            "if (!ok) throw new Error('read failed'); "
            "Reflect.parse(imports.byteArray.toString(bytes), { target: 'module' });"
        )
        r = subprocess.run(["gjs", "-c", parse_cmd], capture_output=True, text=True, env=_gjs_env(), timeout=10)
        self.assertEqual(r.returncode, 0, f"motion.js ESM parse failed: {r.stderr}")

        # Live GJS functional test of motion.js timings, keyed reconciliation, FLIP deltas, reduced motion & bg morph
        motion_uri = "file://" + os.path.abspath(motion_path)
        script = f"""
import Clutter from 'gi://Clutter';
import * as M from '{motion_uri}';

function assert(c, m) {{ if (!c) throw new Error(m); }}

assert(M.SHOW_DURATION_MS === 260, 'show must be 260ms');
assert(M.HIDE_DURATION_MS === 180, 'hide must be 180ms');
assert(M.MORPH_DURATION_MS === 360, 'morph must be 360ms');
assert(M.SHOW_MODE === Clutter.AnimationMode.EASE_OUT_QUINT, 'show mode must be EASE_OUT_QUINT');
assert(M.HIDE_MODE === Clutter.AnimationMode.EASE_IN_QUAD, 'hide mode must be ease-in');
assert(M.MORPH_MODE === Clutter.AnimationMode.EASE_OUT_QUINT, 'morph mode must be EASE_OUT_QUINT');
assert(M.ADD_BOUNCE_MODE === Clutter.AnimationMode.EASE_OUT_BACK, 'add icon must use slight bounce');

const diff = M.reconcileKeyedList(['a', 'b', 'c'], ['b', 'd', 'a']);
assert(JSON.stringify(diff.added) === JSON.stringify(['d']), 'added mismatch');
assert(JSON.stringify(diff.removed) === JSON.stringify(['c']), 'removed mismatch');
assert(JSON.stringify(diff.kept) === JSON.stringify(['b', 'a']), 'kept mismatch');

const deltas = M.computeFlipDeltas(new Map([['a', 10], ['b', 60]]), new Map([['a', 110], ['b', 60]]));
assert(deltas.get('a') === -100 && !deltas.has('b'), 'FLIP delta mismatch');

// Respect disabled animations + remove_all_transitions
let removed = 0;
let eased = null;
let doneCalled = 0;
const mockActor = {{
    translation_x: 20,
    scale_x: 1.0,
    opacity: 100,
    set_pivot_point() {{}},
    remove_all_transitions() {{ removed++; }},
    ease(p) {{ eased = p; }},
}};

M.setAnimationsOverrideForTest(true);
assert(M.effectiveDuration(260) === 260, 'enabled duration');
M.animateShow(mockActor, {{ opacity: 255, translation_y: 0 }});
assert(removed === 1 && eased && eased.duration === 260 && eased.mode === M.SHOW_MODE, 'animateShow ease params');

// Interrupted bg width morph preserves current scale_x
const bgActor = {{
    scale_x: 0.8,
    pivot: null,
    removed: 0,
    eased: null,
    set_pivot_point(px, py) {{ this.pivot = [px, py]; }},
    remove_all_transitions() {{ this.removed++; }},
    ease(p) {{ this.eased = p; }},
}};
M.animateSurfaceWidthMorph(bgActor, 200, 250, {{ pivotX: 0.5 }});
assert(bgActor.removed >= 1 && Math.abs(bgActor.scale_x - 0.64) < 0.001, 'bg morph start scale from interrupted state');
assert(bgActor.eased && bgActor.eased.duration === 360 && bgActor.eased.scale_x === 1.0, 'bg morph target 360ms');

M.setAnimationsOverrideForTest(false);
assert(M.effectiveDuration(260) === 0, 'disabled animations must yield 0ms');
eased = null;
M.animateHide(mockActor, {{ opacity: 0 }}, {{ onComplete: () => {{ doneCalled++; }} }});
assert(eased === null && mockActor.opacity === 0 && doneCalled === 1, 'disabled motion applies synchronously');
M.setAnimationsOverrideForTest(null);

print('BAR_MOTION_D1_OK');
"""
        with tempfile.NamedTemporaryFile("w", suffix=".js", encoding="utf-8", delete=False) as tf:
            tf.write(script)
            tpath = tf.name
        try:
            res = subprocess.run(["gjs", "-m", tpath], capture_output=True, text=True, env=_gjs_env(), timeout=10)
            self.assertEqual(res.returncode, 0, res.stderr + "\n" + res.stdout)
            self.assertIn("BAR_MOTION_D1_OK", res.stdout)
        finally:
            if os.path.exists(tpath):
                os.unlink(tpath)


if __name__ == "__main__":
    unittest.main()
