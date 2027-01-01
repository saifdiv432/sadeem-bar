// appIcons.js - App Launcher, Geometry-Synced Minimizing, MRU Windows, Debounced Tooltips, Localized Menus & Favorite DnD
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Mtk from 'gi://Mtk';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';
import * as DND from 'resource:///org/gnome/shell/ui/dnd.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {
    computeAdaptiveAppsFit,
    computeBarGeometrySpecs,
    computeEffectivePosition,
    computeIndicatorSpecs,
    computeInnerButtonRadius,
    resolveClickAction,
    resolveMiddleClickAction,
} from './barUtils.js';
import * as I18n from './i18n.js';
import * as Motion from './motion.js';

export {
    computeAdaptiveAppsFit,
    computeBarGeometrySpecs,
    computeEffectivePosition,
    computeIndicatorSpecs,
    computeInnerButtonRadius,
    resolveClickAction,
    resolveMiddleClickAction,
};

export class AppIconsBar {
    constructor(settings, containerBox, onMenuStateChanged = null, options = {}) {
        this._settings = settings;
        this._container = containerBox;
        this._onMenuStateChanged = onMenuStateChanged;
        const primaryIdx = Main.layoutManager?.primaryIndex ?? 0;
        this._windowPreviews = options?.windowPreviews || null;
        this._barContainer = options?.barContainer || null;
        this._monitorIndex = Number.isInteger(options?.monitorIndex) ? options.monitorIndex : primaryIdx;
        this._isPrimary = options?.isPrimary !== undefined
            ? Boolean(options.isPrimary)
            : (this._monitorIndex === primaryIdx);
        this._signals = [];
        this._wsSignals = new Map();
        this._menus = [];
        this._menuDestroyIdleIds = new Set();
        this._windowGeomTimerIds = new Set();
        this._geomIdleId = 0;
        this._allocGeomTimerId = 0;
        this._tooltipTimerId = 0;
        this._indUpdateIdleId = 0;
        this._winGeomCache = new WeakMap();
        this._isolateWorkspaces = Boolean(this._settings.get_boolean('isolate-workspaces'));
        this._isolateMonitors = Boolean(this._settings.get_boolean('isolate-monitors'));
        this._windowPreviewsEnabled = Boolean(this._settings.get_boolean('window-previews'));
        this._lastScrollUs = 0;
        this._menuManager = null;
        this._entries = [];
        this._entryMap = new Map();
        this._exitingEntries = new Map();
        this._overflowEntries = [];
        this._effectiveIconSize = null;
        this._lastSignature = '';
        this._rebuildTimerId = 0;
        this._flipIdleId = 0;
        this._hasInitialIcons = false;
        this._hasSadeemMenu = false;
        this._destroyed = false;

        this._ifaceSettings = null;
        try {
            this._ifaceSettings = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
        } catch (_e) {}

        this._tooltip = null;
        this._appsBtn = null;
        this._appsBox = null;
        this._overflowBtn = null;
        this._sep = null;
        this._utilBox = null;

        this._buildStructure();
        this._connectSignals();
        this._rebuildIcons();
        this.updateUtilities();
    }

    _effectivePosition() {
        return computeEffectivePosition(
            this._settings.get_string('layout-mode'),
            this._settings.get_string('position'),
        );
    }

    _specs() {
        return computeBarGeometrySpecs(
            this._settings.get_int('icon-size'),
            this._settings.get_string('corner-radius-preset'),
        );
    }

    _innerRadius(specs = null) {
        const sp = specs || this._specs();
        return computeInnerButtonRadius(
            this._settings.get_string('corner-radius-preset'),
            this._settings.get_int('corner-radius-custom'),
            this._settings.get_string('layout-mode'),
            this._settings.get_boolean('floating'),
            sp.barHeight,
            sp.buttonSize,
        );
    }

    _buttonStyle(specs, innerRadius) {
        return `width: ${specs.buttonWidth}px; height: ${specs.buttonHeight}px; border-radius: ${innerRadius}px;`;
    }

    _isDarkMode() {
        if (!this._ifaceSettings)
            return true;
        try {
            return this._ifaceSettings.get_string('color-scheme') === 'prefer-dark';
        } catch (_e) {
            return true;
        }
    }

    _labels() {
        return {
            apps: I18n.t('apps'),
            trash: I18n.t('trash'),
            showDesktop: I18n.t('show_desktop'),
            newWindow: I18n.t('new_window'),
            pin: I18n.t('pin_to_bar'),
            unpin: I18n.t('unpin'),
            close: I18n.t('close'),
            moreApps: I18n.t('more_apps'),
        };
    }

    _ensureTooltip() {
        if (this._tooltip || this._destroyed || !Main.uiGroup)
            return this._tooltip;
        this._tooltip = new St.Label({
            style_class: 'sadeem-bar-tooltip',
            reactive: false,
            visible: false,
        });
        Main.uiGroup.add_child(this._tooltip);
        return this._tooltip;
    }

    _cancelTooltipTimer() {
        if (this._tooltipTimerId) {
            try {
                GLib.source_remove(this._tooltipTimerId);
            } catch (_e) {}
            this._tooltipTimerId = 0;
        }
    }

    _getMonitor() {
        const lm = Main.layoutManager;
        if (!lm)
            return null;
        if (Array.isArray(lm.monitors) && this._monitorIndex >= 0 && this._monitorIndex < lm.monitors.length)
            return lm.monitors[this._monitorIndex] || lm.primaryMonitor;
        return lm.primaryMonitor || null;
    }

    _showTooltip(actor, text) {
        if (this._destroyed || !actor || !text || actor.is_destroyed?.() || !actor.mapped)
            return;
        const tip = this._ensureTooltip();
        if (!tip)
            return;

        if (this._isDarkMode())
            tip.remove_style_class_name('sadeem-bar-tooltip-light');
        else
            tip.add_style_class_name('sadeem-bar-tooltip-light');

        tip.set_text(String(text));
        tip.show();
        try {
            Main.uiGroup?.set_child_above_sibling(tip, null);
        } catch (_e) {}

        const [, , natW, natH] = tip.get_preferred_size();
        const [ax, ay] = actor.get_transformed_position();
        const [aw, ah] = actor.get_transformed_size();
        const mon = this._getMonitor();

        let tx = Math.round(ax + (aw - natW) / 2);
        let ty = this._effectivePosition() === 'top'
            ? Math.round(ay + ah + 8)
            : Math.round(ay - natH - 8);

        if (mon) {
            tx = Math.max(mon.x + 6, Math.min(tx, mon.x + mon.width - natW - 6));
            ty = Math.max(mon.y + 6, Math.min(ty, mon.y + mon.height - natH - 6));
        }
        tip.set_position(tx, ty);
    }

    hideTooltip() {
        this._cancelTooltipTimer();
        if (this._tooltip && !this._tooltip.is_destroyed?.())
            this._tooltip.hide();
    }

    _hideTooltip() {
        this.hideTooltip();
    }

    _attachAppHover(btn, app) {
        btn.connect('notify::hover', () => {
            if (btn.hover) {
                const wins = this._getSortedAppWindows(app);
                if (this._windowPreviews && this._windowPreviewsEnabled && wins.length > 0) {
                    this.hideTooltip();
                    this._windowPreviews.scheduleShow(
                        btn,
                        app,
                        () => this._getSortedAppWindows(app),
                        this._monitorIndex,
                        this._effectivePosition(),
                    );
                } else {
                    const delayMs = this._windowPreviews?.isOpen ? 380 : 250;
                    this._windowPreviews?.scheduleHide?.();
                    this._cancelTooltipTimer();
                    this._tooltipTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delayMs, () => {
                        this._tooltipTimerId = 0;
                        if (!this._destroyed && !btn.is_destroyed?.() && btn.hover && btn.mapped && !this._windowPreviews?.isOpen)
                            this._showTooltip(btn, app.get_name() || '');
                        return GLib.SOURCE_REMOVE;
                    });
                }
            } else {
                this.hideTooltip();
                this._windowPreviews?.scheduleHide?.();
            }
        });
        btn.connect('button-press-event', () => {
            this.hideTooltip();
            return Clutter.EVENT_PROPAGATE;
        });
    }

    _attachTooltip(actor, labelGetter) {
        actor.connect('notify::hover', () => {
            if (actor.hover) {
                this._cancelTooltipTimer();
                this._tooltipTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
                    this._tooltipTimerId = 0;
                    if (!this._destroyed && !actor.is_destroyed?.() && actor.hover && actor.mapped)
                        this._showTooltip(actor, labelGetter());
                    return GLib.SOURCE_REMOVE;
                });
            } else {
                this.hideTooltip();
            }
        });
        actor.connect('button-press-event', () => {
            this.hideTooltip();
            return Clutter.EVENT_PROPAGATE;
        });
    }

    _buildStructure() {
        const specs = this._specs();
        const innerRadius = this._innerRadius(specs);
        const btnStyle = this._buttonStyle(specs, innerRadius);

        this._appsBtn = new St.Button({
            style_class: 'sadeem-bar-util-btn sadeem-bar-apps-btn',
            style: btnStyle,
            reactive: true,
            can_focus: true,
            track_hover: true,
            button_mask: St.ButtonMask.PRIMARY,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._appsBtn.set_child(new St.Icon({
            icon_name: 'view-app-grid-symbolic',
            icon_size: specs.utilIconSize,
        }));
        this._appsBtn.connect('clicked', () => {
            this.hideTooltip();
            Main.overview?.showApps?.();
        });
        this._attachTooltip(this._appsBtn, () => this._labels().apps);

        this._appsBox = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            style_class: 'sadeem-bar-apps-box',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._setupAppsDropDelegate();

        const allocId = this._appsBox.connect('notify::allocation', () => {
            if (this._destroyed)
                return;
            if (this._allocGeomTimerId) {
                try {
                    GLib.source_remove(this._allocGeomTimerId);
                } catch (_e) {}
                this._allocGeomTimerId = 0;
            }
            this._allocGeomTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 80, () => {
                this._allocGeomTimerId = 0;
                if (!this._destroyed)
                    this.syncIconGeometries();
                return GLib.SOURCE_REMOVE;
            });
        });
        this._signals.push({ obj: this._appsBox, id: allocId });

        this._overflowBtn = new St.Button({
            style_class: 'sadeem-bar-util-btn sadeem-bar-overflow-btn',
            style: btnStyle,
            reactive: true,
            can_focus: true,
            track_hover: true,
            button_mask: St.ButtonMask.PRIMARY,
            y_align: Clutter.ActorAlign.CENTER,
            visible: false,
        });
        this._overflowBtn.set_child(new St.Icon({
            icon_name: 'view-more-horizontal-symbolic',
            icon_size: specs.utilIconSize,
        }));
        this._overflowBtn.connect('clicked', () => {
            this._openOverflowMenu();
        });
        this._attachTooltip(this._overflowBtn, () => this._labels().moreApps);

        this._sep = new St.Widget({
            style_class: 'sadeem-bar-sep',
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._utilBox = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            style_class: 'sadeem-bar-util-box',
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._container.add_child(this._appsBtn);
        this._container.add_child(this._appsBox);
        this._container.add_child(this._overflowBtn);
        this._container.add_child(this._sep);
        this._container.add_child(this._utilBox);
    }

    _computeDropFavoriteTarget(sourceAppId, localX) {
        const favEntries = this._entries.filter((e) => e.isFavorite);
        if (favEntries.length === 0)
            return { srcIdx: -1, targetPos: -1 };
        const srcIdx = favEntries.findIndex((e) => e.app.get_id() === sourceAppId);
        if (srcIdx < 0)
            return { srcIdx: -1, targetPos: -1 };

        const isRtl = Clutter.get_default_text_direction() === Clutter.TextDirection.RTL || I18n.isRtl();
        let insertSlot = favEntries.length;
        for (let i = 0; i < favEntries.length; i++) {
            const box = favEntries[i].btn.get_allocation_box();
            const midX = (box.x1 + box.x2) / 2;
            if (isRtl ? (localX > midX) : (localX < midX)) {
                insertSlot = i;
                break;
            }
        }
        const rawPos = insertSlot > srcIdx ? insertSlot - 1 : insertSlot;
        const targetPos = Math.max(0, Math.min(favEntries.length - 1, rawPos));
        return { srcIdx, targetPos };
    }

    _setupAppsDropDelegate() {
        this._appsBox._delegate = {
            handleDragOver: (source, _actor, x, _y, _time) => {
                if (!source?.sadeemBarFavorite || !source?.app)
                    return DND.DragMotionResult.NO_DROP;
                const { targetPos } = this._computeDropFavoriteTarget(source.app.get_id(), x);
                return targetPos >= 0
                    ? DND.DragMotionResult.MOVE_DROP
                    : DND.DragMotionResult.NO_DROP;
            },
            acceptDrop: (source, _actor, x, _y, _time) => {
                if (!source?.sadeemBarFavorite || !source?.app)
                    return false;
                const appId = source.app.get_id();
                const { srcIdx, targetPos } = this._computeDropFavoriteTarget(appId, x);
                if (targetPos < 0 || targetPos === srcIdx)
                    return false;
                try {
                    const favs = AppFavorites.getAppFavorites();
                    favs?.moveFavoriteToPos?.(appId, targetPos);
                } catch (_e) {
                    return false;
                }
                return true;
            },
        };
    }

    _watchWorkspace(ws) {
        if (!ws || this._wsSignals.has(ws))
            return;
        const wrId = ws.connect('window-removed', () => {
            this._scheduleSync(false);
        });
        this._wsSignals.set(ws, wrId);
    }

    _unwatchWorkspace(ws) {
        const sigId = this._wsSignals.get(ws);
        if (sigId && ws) {
            try {
                ws.disconnect(sigId);
            } catch (_e) {}
        }
        this._wsSignals.delete(ws);
    }

    _connectSignals() {
        const favs = AppFavorites.getAppFavorites();
        if (favs) {
            const id = favs.connect('changed', () => this._scheduleSync(true));
            this._signals.push({ obj: favs, id });
        }
        const appSys = Shell.AppSystem.get_default();
        if (appSys) {
            const id = appSys.connect('app-state-changed', () => this._scheduleSync(false));
            this._signals.push({ obj: appSys, id });
        }
        const tracker = Shell.WindowTracker.get_default();
        if (tracker) {
            const id = tracker.connect('notify::focus-app', () => this.updateIndicators());
            this._signals.push({ obj: tracker, id });
        }
        if (global.display) {
            const fwId = global.display.connect('notify::focus-window', () => this.updateIndicators());
            this._signals.push({ obj: global.display, id: fwId });
            const wcId = global.display.connect('window-created', () => {
                this._scheduleSync(false);
                let tid = 0;
                tid = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 180, () => {
                    this._windowGeomTimerIds.delete(tid);
                    if (!this._destroyed)
                        this.syncIconGeometries();
                    return GLib.SOURCE_REMOVE;
                });
                this._windowGeomTimerIds.add(tid);
            });
            const wemId = global.display.connect('window-entered-monitor', () => {
                if (this._isolateMonitors)
                    this._scheduleSync(true);
            });
            const wlmId = global.display.connect('window-left-monitor', () => {
                if (this._isolateMonitors)
                    this._scheduleSync(true);
            });
            this._signals.push(
                { obj: global.display, id: wcId },
                { obj: global.display, id: wemId },
                { obj: global.display, id: wlmId },
            );
        }

        const wsMgr = global.workspace_manager;
        if (wsMgr) {
            const nWs = wsMgr.get_n_workspaces?.() || 0;
            for (let i = 0; i < nWs; i++)
                this._watchWorkspace(wsMgr.get_workspace_by_index(i));

            const awId = wsMgr.connect('active-workspace-changed', () => {
                if (this._isolateWorkspaces)
                    this._scheduleSync(true);
                else
                    this.updateIndicators();
            });
            const waId = wsMgr.connect('workspace-added', (_m, index) => {
                this._watchWorkspace(wsMgr.get_workspace_by_index(index));
            });
            const wrId = wsMgr.connect('workspace-removed', () => {
                const activeSet = new Set();
                const count = wsMgr.get_n_workspaces?.() || 0;
                for (let i = 0; i < count; i++)
                    activeSet.add(wsMgr.get_workspace_by_index(i));
                for (const ws of [...this._wsSignals.keys()]) {
                    if (!activeSet.has(ws))
                        this._unwatchWorkspace(ws);
                }
            });
            this._signals.push({ obj: wsMgr, id: awId }, { obj: wsMgr, id: waId }, { obj: wsMgr, id: wrId });
        }

        try {
            // Share shell menu manager so clicking panel/system menus closes bar context menus automatically
            this._menuManager = Main.panel?.menuManager || new PopupMenu.PopupMenuManager(this._container);
        } catch (_e) {}
    }

    _scheduleSync(forceRebuild) {
        if (this._destroyed)
            return;
        if (forceRebuild)
            this._lastSignature = '';
        if (this._rebuildTimerId)
            return;
        this._rebuildTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 50, () => {
            this._rebuildTimerId = 0;
            if (this._destroyed)
                return GLib.SOURCE_REMOVE;
            const apps = this._collectApps();
            const sig = apps.map((e) => `${e.app.get_id()}:${e.isFavorite ? 1 : 0}`).join('|');
            if (sig !== this._lastSignature) {
                this._rebuildIcons(apps, sig);
            } else {
                this.updateIndicators();
                this.syncIconGeometries();
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    syncIconGeometries() {
        if (this._destroyed || typeof Mtk?.Rectangle !== 'function' || (!this._isPrimary && !this._isMonitorIsolationActive()))
            return;

        if (this._geomIdleId) {
            try {
                GLib.source_remove(this._geomIdleId);
            } catch (_e) {}
            this._geomIdleId = 0;
        }

        this._geomIdleId = GLib.idle_add(GLib.PRIORITY_LOW, () => {
            this._geomIdleId = 0;
            if (this._destroyed || typeof Mtk?.Rectangle !== 'function')
                return GLib.SOURCE_REMOVE;

            for (const entry of this._entries) {
                const btn = entry.btn;
                if (!btn || btn.is_destroyed?.() || !btn.mapped || btn.get_stage() == null)
                    continue;
                const [rawX, rawY] = btn.get_transformed_position();
                const [rawW, rawH] = btn.get_transformed_size();
                if (!Number.isFinite(rawX) || !Number.isFinite(rawY) ||
                    !Number.isFinite(rawW) || !Number.isFinite(rawH) ||
                    rawW <= 0 || rawH <= 0)
                    continue;

                const rx = Math.round(rawX);
                const ry = Math.round(rawY);
                const rw = Math.round(rawW);
                const rh = Math.round(rawH);
                const rect = new Mtk.Rectangle({ x: rx, y: ry, width: rw, height: rh });
                const wins = this._getSortedAppWindows(entry.app);
                for (const w of wins) {
                    const prev = this._winGeomCache.get(w);
                    if (prev && prev.x === rx && prev.y === ry && prev.width === rw && prev.height === rh)
                        continue;
                    this._winGeomCache.set(w, { x: rx, y: ry, width: rw, height: rh });
                    try {
                        w.set_icon_geometry(rect);
                    } catch (_e) {}
                }
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    _clearAllIconGeometries() {
        const shouldClearWin = (w) => Boolean(w && (this._isPrimary || w.get_monitor?.() === this._monitorIndex));
        for (const entry of this._entries) {
            try {
                const wins = entry.app?.get_windows?.() || [];
                for (const w of wins) {
                    if (!shouldClearWin(w))
                        continue;
                    try {
                        w.set_icon_geometry(null);
                    } catch (_e) {}
                }
            } catch (_e) {}
        }
        try {
            const running = Shell.AppSystem.get_default()?.get_running?.() || [];
            for (const app of running) {
                for (const w of app.get_windows?.() || []) {
                    if (!shouldClearWin(w))
                        continue;
                    try {
                        w.set_icon_geometry(null);
                    } catch (_e) {}
                }
            }
        } catch (_e) {}
    }

    hasOpenMenus() {
        return this._menus.some((m) => Boolean(m?.isOpen));
    }

    _isMonitorIsolationActive() {
        return Boolean(
            this._isolateMonitors &&
            this._settings.get_string('multi-monitor-mode') === 'all' &&
            (Main.layoutManager?.monitors?.length || 1) > 1
        );
    }

    refreshWorkspaceIsolation() {
        this._isolateWorkspaces = Boolean(this._settings.get_boolean('isolate-workspaces'));
        this._scheduleSync(true);
    }

    refreshMonitorIsolation() {
        this._isolateMonitors = Boolean(this._settings.get_boolean('isolate-monitors'));
        this._scheduleSync(true);
    }

    refreshWindowPreviewsSetting() {
        this._windowPreviewsEnabled = Boolean(this._settings.get_boolean('window-previews'));
        if (!this._windowPreviewsEnabled)
            this._windowPreviews?.hideImmediate?.();
    }

    _getAppWindows(app, { stable = false } = {}) {
        let wins = (app?.get_windows?.() || []).filter((w) => !w.is_skip_taskbar?.());
        if (this._isolateWorkspaces) {
            const activeWs = global.workspace_manager?.get_active_workspace?.();
            if (activeWs) {
                wins = wins.filter((w) =>
                    w.get_workspace?.() === activeWs || Boolean(w.is_on_all_workspaces?.())
                );
            }
        }
        if (this._isMonitorIsolationActive()) {
            wins = wins.filter((w) => w.get_monitor?.() === this._monitorIndex);
        }
        if (stable) {
            wins.sort((a, b) =>
                (a.get_stable_sequence?.() ?? a.get_id?.() ?? 0) -
                (b.get_stable_sequence?.() ?? b.get_id?.() ?? 0)
            );
        } else {
            wins.sort((a, b) => (b.get_user_time?.() || 0) - (a.get_user_time?.() || 0));
        }
        return wins;
    }

    _getSortedAppWindows(app) {
        return this._getAppWindows(app, { stable: false });
    }

    _getStableAppWindows(app) {
        return this._getAppWindows(app, { stable: true });
    }

    _destroyMenu(menu) {
        if (!menu)
            return;
        const idx = this._menus.indexOf(menu);
        if (idx >= 0)
            this._menus.splice(idx, 1);
        try {
            if (menu.isOpen)
                menu.close(0);
        } catch (_e) {}
        try {
            if (this._menuManager)
                this._menuManager.removeMenu(menu);
        } catch (_e) {}
        try {
            menu.destroy();
        } catch (_e) {}
    }

    _clearMenus() {
        for (const m of [...this._menus])
            this._destroyMenu(m);
        this._menus = [];
    }

    _collectApps() {
        const favs = AppFavorites.getAppFavorites();
        const favList = favs ? favs.getFavorites() : [];
        const favIds = new Set(favList.map((a) => a.get_id()));
        const result = favList.map((app) => ({ app, isFavorite: true }));

        const isolated = this._isolateWorkspaces || this._isMonitorIsolationActive();
        const running = Shell.AppSystem.get_default()?.get_running() || [];
        for (const app of running) {
            const id = app.get_id();
            if (favIds.has(id))
                continue;
            const wins = this._getSortedAppWindows(app);
            const isStarting = !isolated && (app.get_state?.() === Shell.AppState.STARTING);
            if (wins.length > 0 || isStarting)
                result.push({ app, isFavorite: false });
        }
        return result;
    }

    _openContextMenu(btn, app, isFavorite, side) {
        this.hideTooltip();
        this._windowPreviews?.hideImmediate?.();
        // Close & destroy any previously open context menu before creating a new one
        this._clearMenus();

        const labels = this._labels();
        const menu = new PopupMenu.PopupMenu(btn, 0.5, side);
        if (this._menuManager)
            this._menuManager.addMenu(menu);
        Main.uiGroup?.add_child(menu.actor);
        menu.actor.hide();
        this._menus.push(menu);

        menu.connect('open-state-changed', (_m, isOpen) => {
            if (this._destroyed)
                return;
            if (typeof this._onMenuStateChanged === 'function')
                this._onMenuStateChanged(Boolean(isOpen));
            if (!isOpen) {
                let idleId = 0;
                idleId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                    this._menuDestroyIdleIds.delete(idleId);
                    if (this._destroyed)
                        return GLib.SOURCE_REMOVE;
                    this._destroyMenu(menu);
                    return GLib.SOURCE_REMOVE;
                });
                this._menuDestroyIdleIds.add(idleId);
            }
        });

        const titleItem = new PopupMenu.PopupMenuItem(app.get_name(), { reactive: false });
        menu.addMenuItem(titleItem);
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const hasBuiltinNewWin = Boolean(app.can_open_new_window?.());
        if (hasBuiltinNewWin) {
            const newWinItem = new PopupMenu.PopupMenuItem(labels.newWindow);
            newWinItem.connect('activate', () => app.open_new_window(-1));
            menu.addMenuItem(newWinItem);
        }

        const appInfo = app.app_info || app.get_app_info?.();
        const actions = appInfo?.list_actions?.() || [];
        if (actions.length > 0) {
            for (const action of actions) {
                const normAction = String(action || '').trim().toLowerCase();
                if (hasBuiltinNewWin && (normAction === 'new-window' || normAction === 'new_window'))
                    continue;
                let actionLabel = action;
                try {
                    actionLabel = appInfo.get_action_name(action) || action;
                } catch (_e) {}
                const actItem = new PopupMenu.PopupMenuItem(actionLabel);
                actItem.connect('activate', () => {
                    try {
                        if (typeof app.launch_action === 'function')
                            app.launch_action(action, global.get_current_time?.() || 0, -1);
                        else
                            appInfo.launch_action(action, null);
                    } catch (_e) {}
                });
                menu.addMenuItem(actItem);
            }
        }

        const favs = AppFavorites.getAppFavorites();
        const appId = app.get_id();
        if (favs && appId && !app.is_window_backed()) {
            const pinItem = new PopupMenu.PopupMenuItem(isFavorite ? labels.unpin : labels.pin);
            pinItem.connect('activate', () => {
                if (isFavorite)
                    favs.removeFavorite(appId);
                else
                    favs.addFavorite(appId);
            });
            menu.addMenuItem(pinItem);
        }

        const wins = this._getSortedAppWindows(app);
        if (wins.length > 0) {
            menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
            const closeItem = new PopupMenu.PopupMenuItem(labels.close);
            closeItem.connect('activate', () => {
                const ts = global.get_current_time ? global.get_current_time() : 0;
                for (const w of wins)
                    w.delete(ts);
            });
            menu.addMenuItem(closeItem);
        }

        menu.toggle();
    }

    _openOverflowMenu() {
        if (this._destroyed || !this._overflowBtn || this._overflowEntries.length === 0)
            return;
        this.hideTooltip();
        this._windowPreviews?.hideImmediate?.();
        this._clearMenus();

        const side = this._effectivePosition() === 'top' ? St.Side.TOP : St.Side.BOTTOM;
        const menu = new PopupMenu.PopupMenu(this._overflowBtn, 0.5, side);
        if (this._menuManager)
            this._menuManager.addMenu(menu);
        Main.uiGroup?.add_child(menu.actor);
        menu.actor.hide();
        this._menus.push(menu);

        menu.connect('open-state-changed', (_m, isOpen) => {
            if (this._destroyed)
                return;
            if (typeof this._onMenuStateChanged === 'function')
                this._onMenuStateChanged(Boolean(isOpen));
            if (!isOpen) {
                let idleId = 0;
                idleId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                    this._menuDestroyIdleIds.delete(idleId);
                    if (this._destroyed)
                        return GLib.SOURCE_REMOVE;
                    this._destroyMenu(menu);
                    return GLib.SOURCE_REMOVE;
                });
                this._menuDestroyIdleIds.add(idleId);
            }
        });

        for (const entry of this._overflowEntries) {
            const app = entry.app;
            const wins = this._getSortedAppWindows(app);
            const item = new PopupMenu.PopupBaseMenuItem();
            const row = new St.BoxLayout({
                orientation: Clutter.Orientation.HORIZONTAL,
                style: 'spacing: 10px;',
                y_align: Clutter.ActorAlign.CENTER,
            });
            row.add_child(app.create_icon_texture(20));
            row.add_child(new St.Label({
                text: wins.length > 0 ? `${app.get_name()} •` : app.get_name(),
                y_align: Clutter.ActorAlign.CENTER,
            }));
            item.add_child(row);
            item.connect('activate', () => {
                const curWins = this._getSortedAppWindows(app);
                if (curWins[0])
                    Main.activateWindow(curWins[0]);
                else
                    app.activate();
            });
            menu.addMenuItem(item);
        }

        menu.toggle();
    }

    reconcileOverflow() {
        if (this._destroyed)
            return;
        const mon = this._getMonitor();
        const monWidth = mon?.width || 1920;
        const layoutMode = this._settings.get_string('layout-mode');
        const floating = this._settings.get_boolean('floating');
        const floatingMargin = this._settings.get_int('floating-margin');
        const cornerPreset = this._settings.get_string('corner-radius-preset');
        const requestedIconSize = this._settings.get_int('icon-size');
        const barSpecs = this._specs();

        const systemWidth = (layoutMode === 'dock' || !this._isPrimary)
            ? 0
            : (this._barContainer?.getSystemIslandPreferredWidth?.() ?? 240);
        const startW = this._barContainer?.getStartSlotPreferredWidth?.() || 0;
        const appsBtnW = this._appsBtn?.visible ? (barSpecs.buttonWidth + 4) : 0;
        const sepW = this._sep?.visible ? 13 : 0;
        const utilCount = this._utilBox?.visible ? (this._utilBox.get_n_children?.() || 0) : 0;
        const utilW = utilCount * (barSpecs.buttonWidth + 4);
        const fixedAppsChromeWidth = (barSpecs.islandHPad * 2) + 2 + startW + appsBtnW + sepW + utilW + 12;

        const fit = computeAdaptiveAppsFit({
            monWidth,
            layoutMode,
            floating,
            floatingMargin,
            cornerPreset,
            requestedIconSize,
            minIconSize: 24,
            appCount: this._entries.length,
            systemWidth,
            fixedAppsChromeWidth,
            itemSpacing: 4,
        });

        this._effectiveIconSize = fit.effectiveIconSize;
        const effSpecs = computeBarGeometrySpecs(fit.effectiveIconSize, cornerPreset);
        const innerRadius = computeInnerButtonRadius(
            cornerPreset,
            this._settings.get_int('corner-radius-custom'),
            layoutMode,
            floating,
            barSpecs.barHeight,
            effSpecs.buttonSize,
        );
        const btnStyle = this._buttonStyle(effSpecs, innerRadius);
        const binStyle = `width: ${effSpecs.iconSize}px; height: ${effSpecs.iconSize}px;`;

        for (let i = 0; i < this._entries.length; i++) {
            const entry = this._entries[i];
            const shouldShow = i < fit.visibleCount;
            if (entry.btn.visible !== shouldShow)
                entry.btn.visible = shouldShow;
            if (shouldShow && entry._appliedIconSize !== effSpecs.iconSize) {
                entry._appliedIconSize = effSpecs.iconSize;
                entry.btn.set_style(btnStyle);
                entry.iconBin.set_style(binStyle);
                entry.iconBin.set_child(entry.app.create_icon_texture(effSpecs.iconSize));
            }
        }

        this._overflowEntries = this._entries.slice(fit.visibleCount);
        if (this._overflowBtn) {
            const hasOverflow = this._overflowEntries.length > 0;
            this._overflowBtn.visible = hasOverflow;
            if (hasOverflow) {
                this._overflowBtn.set_style(btnStyle);
                this._overflowBtn.set_accessible_name(`${this._labels().moreApps} (${this._overflowEntries.length})`);
                const ico = this._overflowBtn.get_child();
                if (ico && 'icon_size' in ico)
                    ico.icon_size = effSpecs.utilIconSize;
            }
        }
    }

    _renderIndicatorBox(entry, focusApp, indStyle, position) {
        const wins = this._getSortedAppWindows(entry.app);
        const isFocused = focusApp === entry.app;
        const nextSig = `${indStyle}:${wins.length}:${isFocused ? 1 : 0}:${position}`;
        if (entry._lastIndSig === nextSig)
            return;
        entry._lastIndSig = nextSig;

        if (isFocused)
            entry.btn.add_style_class_name('sadeem-bar-app-active');
        else
            entry.btn.remove_style_class_name('sadeem-bar-app-active');

        // Keep indicator strip on active edge + 4px transparent balancer on opposite edge for true optical centering
        const expectedFirst = position === 'top' ? entry.indBox : entry.topSpacer;
        if (entry.stack.get_child_at_index?.(0) !== expectedFirst) {
            entry.stack.remove_child(entry.topSpacer);
            entry.stack.remove_child(entry.iconBin);
            entry.stack.remove_child(entry.indBox);
            if (position === 'top') {
                entry.stack.add_child(entry.indBox);
                entry.stack.add_child(entry.iconBin);
                entry.stack.add_child(entry.topSpacer);
            } else {
                entry.stack.add_child(entry.topSpacer);
                entry.stack.add_child(entry.iconBin);
                entry.stack.add_child(entry.indBox);
            }
        }

        entry.indBox.destroy_all_children();
        const specs = computeIndicatorSpecs(indStyle, wins.length, isFocused);
        for (const sp of specs) {
            entry.indBox.add_child(new St.Widget({
                style_class: `sadeem-bar-ind sadeem-bar-ind-${sp.kind}` +
                    (sp.focused ? ' sadeem-bar-ind-focused' : ''),
            }));
        }
        if (specs.length === 0) {
            entry.indBox.add_child(new St.Widget({ style_class: 'sadeem-bar-ind-placeholder' }));
        }
    }

    _createAppEntry(app, isFavorite, focusApp, specs, innerRadius, indStyle, position) {
        const btn = new St.Button({
            style_class: 'sadeem-bar-app-btn',
            style: this._buttonStyle(specs, innerRadius),
            reactive: true,
            can_focus: true,
            track_hover: true,
            button_mask: St.ButtonMask.PRIMARY,
            y_align: Clutter.ActorAlign.CENTER,
        });
        btn.set_accessible_name(app.get_name());

        const stack = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'sadeem-bar-app-inner',
            y_align: Clutter.ActorAlign.CENTER,
        });

        const topSpacer = new St.Widget({
            style_class: 'sadeem-bar-ind-top-pad',
        });

        const iconBin = new St.Bin({
            style_class: 'sadeem-bar-icon-bin',
            style: `width: ${specs.iconSize}px; height: ${specs.iconSize}px;`,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
            child: app.create_icon_texture(specs.iconSize),
        });

        const indBox = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            style_class: 'sadeem-bar-ind-row',
            x_align: Clutter.ActorAlign.CENTER,
        });

        if (position === 'top') {
            stack.add_child(indBox);
            stack.add_child(iconBin);
            stack.add_child(topSpacer);
        } else {
            stack.add_child(topSpacer);
            stack.add_child(iconBin);
            stack.add_child(indBox);
        }

        btn.set_child(stack);

        const entry = { app, isFavorite, btn, stack, topSpacer, iconBin, indBox, _appliedIconSize: specs.iconSize };
        this._renderIndicatorBox(entry, focusApp, indStyle, position);
        this._attachAppHover(btn, app);

        btn.connect('button-press-event', (_actor, event) => {
            this.hideTooltip();
            const button = event.get_button();
            if (button === 3) {
                this._windowPreviews?.hideImmediate?.();
                const side = this._effectivePosition() === 'top' ? St.Side.TOP : St.Side.BOTTOM;
                this._openContextMenu(btn, app, isFavorite, side);
                return Clutter.EVENT_STOP;
            }
            if (button === 2) {
                this._windowPreviews?.hideImmediate?.();
                const curWins = this._getSortedAppWindows(app);
                const midAction = resolveMiddleClickAction(
                    this._settings.get_string('middle-click-action'),
                    curWins.length,
                );
                if (midAction === 'new-window') {
                    app.open_new_window(-1);
                } else if (midAction === 'close') {
                    const ts = global.get_current_time ? global.get_current_time() : 0;
                    for (const w of curWins)
                        w.delete(ts);
                }
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });

        btn.connect('clicked', () => {
            this.hideTooltip();
            const curWins = this._getSortedAppWindows(app);
            const isFocusedApp = Shell.WindowTracker.get_default()?.focus_app === app;
            const action = resolveClickAction(
                this._settings.get_string('click-action'),
                curWins.length,
                isFocusedApp,
            );

            if (action === 'previews' && this._windowPreviews) {
                this._windowPreviews.toggleImmediate(
                    btn,
                    app,
                    () => this._getSortedAppWindows(app),
                    this._monitorIndex,
                    this._effectivePosition(),
                );
                return;
            }

            this._windowPreviews?.hideImmediate?.();
            if (action === 'launch') {
                app.activate();
            } else if (action === 'overview') {
                Main.overview?.toggle?.();
            } else if (action === 'minimize') {
                const target = curWins[0];
                if (target) {
                    if (target.minimized)
                        Main.activateWindow(target);
                    else
                        target.minimize();
                }
            } else if (action === 'cycle') {
                const cycleWins = this._getStableAppWindows(app);
                if (cycleWins.length <= 1) {
                    if (cycleWins[0])
                        Main.activateWindow(cycleWins[0]);
                } else {
                    const focused = global.display?.focus_window;
                    const idx = cycleWins.indexOf(focused);
                    const nxt = idx >= 0 ? cycleWins[(idx + 1) % cycleWins.length] : cycleWins[0];
                    Main.activateWindow(nxt);
                }
            } else if (curWins[0]) {
                Main.activateWindow(curWins[0]);
            }
        });

        btn.connect('scroll-event', (_actor, event) => {
            this._windowPreviews?.hideImmediate?.();
            const scrollAction = this._settings.get_string('scroll-action');
            if (scrollAction === 'none')
                return Clutter.EVENT_PROPAGATE;

            const dir = event.get_scroll_direction?.();
            let delta = 0;
            if (dir === Clutter.ScrollDirection.UP || dir === Clutter.ScrollDirection.LEFT) {
                delta = -1;
            } else if (dir === Clutter.ScrollDirection.DOWN || dir === Clutter.ScrollDirection.RIGHT) {
                delta = 1;
            } else if (dir === Clutter.ScrollDirection.SMOOTH) {
                const [, dy] = event.get_scroll_delta?.() || [0, 0];
                if (Math.abs(dy) >= 0.05)
                    delta = dy > 0 ? 1 : -1;
            }
            if (delta === 0)
                return Clutter.EVENT_PROPAGATE;

            const nowUs = GLib.get_monotonic_time();
            if (nowUs - this._lastScrollUs < 120000)
                return Clutter.EVENT_STOP;
            this._lastScrollUs = nowUs;

            if (scrollAction === 'cycle-windows') {
                const cycleWins = this._getStableAppWindows(app);
                if (cycleWins.length === 0)
                    return Clutter.EVENT_PROPAGATE;
                const focused = global.display?.focus_window;
                const idx = cycleWins.indexOf(focused);
                const nextIdx = idx < 0
                    ? 0
                    : (idx + delta + cycleWins.length) % cycleWins.length;
                Main.activateWindow(cycleWins[nextIdx]);
                return Clutter.EVENT_STOP;
            }

            if (scrollAction === 'switch-workspace') {
                const wsMgr = global.workspace_manager;
                if (wsMgr) {
                    const cur = wsMgr.get_active_workspace_index();
                    const count = wsMgr.get_n_workspaces();
                    const nextIdx = Math.max(0, Math.min(count - 1, cur + delta));
                    if (nextIdx !== cur)
                        wsMgr.get_workspace_by_index(nextIdx)?.activate(global.get_current_time?.() || 0);
                }
                return Clutter.EVENT_STOP;
            }

            return Clutter.EVENT_PROPAGATE;
        });

        if (isFavorite && !app.is_window_backed())
            this._attachFavoriteDnd(btn, app, iconBin);

        return entry;
    }

    _attachFavoriteDnd(btn, app, iconBin) {
        if (btn._sadeemDragAttached)
            return;
        btn._sadeemDragAttached = true;
        btn._delegate = {
            sadeemBarFavorite: true,
            app,
            getDragActor: () => app.create_icon_texture(this._specs().iconSize),
            getDragActorSource: () => iconBin,
        };
        try {
            const draggable = DND.makeDraggable(btn, { dragActorOpacity: 210 });
            draggable?.connect?.('drag-begin', () => {
                this.hideTooltip();
                this._windowPreviews?.hideImmediate?.();
            });
        } catch (_e) {}
    }

    _cancelFlipIdle() {
        if (this._flipIdleId) {
            try {
                GLib.source_remove(this._flipIdleId);
            } catch (_e) {}
            this._flipIdleId = 0;
        }
    }

    _rebuildIcons(appsList = null, sig = null) {
        if (this._destroyed)
            return;

        this.hideTooltip();
        this._windowPreviews?.hideImmediate?.();
        this._clearMenus();
        this._cancelFlipIdle();

        const apps = appsList || this._collectApps();
        this._lastSignature = sig !== null
            ? sig
            : apps.map((e) => `${e.app.get_id()}:${e.isFavorite ? 1 : 0}`).join('|');

        const specs = this._specs();
        const innerRadius = this._innerRadius(specs);
        const indStyle = this._settings.get_string('indicator-style');
        const position = this._effectivePosition();
        const focusApp = Shell.WindowTracker.get_default()?.focus_app || null;
        const animateChanges = this._hasInitialIcons && Motion.isMotionEnabled();

        // Capture old visual X positions of currently live entries before keyed mutation (for FLIP slide)
        const prevPositions = new Map();
        const prevKeys = [];
        for (const entry of this._entries) {
            const key = entry.app.get_id();
            prevKeys.push(key);
            if (entry.btn && !entry.btn.is_destroyed?.() && entry.btn.mapped) {
                const bx = Number.isFinite(entry.btn.x) ? entry.btn.x : 0;
                const tx = Number.isFinite(entry.btn.translation_x) ? entry.btn.translation_x : 0;
                prevPositions.set(key, bx + tx);
            }
        }

        const nextKeys = apps.map((e) => e.app.get_id());
        const diff = Motion.reconcileKeyedList(prevKeys, nextKeys);
        const addedSet = new Set(diff.added);

        // Snapshot island width on independent background layer before mutating children
        if (animateChanges)
            this._barContainer?.beginAppsIslandWidthMorph?.();

        // 1. Shrink and destroy removed entries smoothly via keyed reconciliation
        for (const remKey of diff.removed) {
            const entry = this._entryMap.get(remKey);
            this._entryMap.delete(remKey);
            if (!entry?.btn || entry.btn.is_destroyed?.())
                continue;
            const btn = entry.btn;
            this._exitingEntries.set(remKey, entry);
            Motion.animateIconRemove(btn, () => {
                if (this._exitingEntries.get(remKey) !== entry)
                    return;
                this._exitingEntries.delete(remKey);
                if (!btn.is_destroyed?.()) {
                    try {
                        if (btn.get_parent() === this._appsBox)
                            this._appsBox.remove_child(btn);
                        btn.destroy();
                    } catch (_e) {}
                }
                if (!this._destroyed)
                    this.syncIconGeometries();
            }, !animateChanges);
        }

        // 2. Reconcile kept, rescued, and newly added entries in exact target order
        const nextEntries = [];
        for (let i = 0; i < apps.length; i++) {
            const { app, isFavorite } = apps[i];
            const key = app.get_id();
            let entry = this._entryMap.get(key) || null;
            let rescued = false;

            if (!entry && this._exitingEntries.has(key)) {
                entry = this._exitingEntries.get(key);
                this._exitingEntries.delete(key);
                rescued = true;
            }

            if (entry && entry.btn && !entry.btn.is_destroyed?.()) {
                entry.app = app;
                entry.isFavorite = isFavorite;
                if (isFavorite && !app.is_window_backed())
                    this._attachFavoriteDnd(entry.btn, app, entry.iconBin);
                this._renderIndicatorBox(entry, focusApp, indStyle, position);
                if (rescued) {
                    entry.btn.reactive = true;
                    Motion.animateShow(entry.btn, { scale_x: 1.0, scale_y: 1.0, opacity: 255 }, {
                        immediate: !animateChanges,
                    });
                }
                if (entry.btn.get_parent() !== this._appsBox)
                    this._appsBox.add_child(entry.btn);
                this._appsBox.set_child_at_index(entry.btn, i);
            } else {
                entry = this._createAppEntry(app, isFavorite, focusApp, specs, innerRadius, indStyle, position);
                this._appsBox.insert_child_at_index(entry.btn, i);
                if (addedSet.has(key))
                    Motion.animateIconAdd(entry.btn, !animateChanges);
            }

            this._entryMap.set(key, entry);
            nextEntries.push(entry);
        }

        this._entries = nextEntries;
        this._hasInitialIcons = true;

        this.reconcileOverflow();

        // 3. After one layout pass, FLIP-slide kept entries & morph independent island background width
        if (animateChanges) {
            this._flipIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                this._flipIdleId = 0;
                if (this._destroyed)
                    return GLib.SOURCE_REMOVE;

                const nextPositions = new Map();
                for (const entry of this._entries) {
                    const key = entry.app.get_id();
                    if (addedSet.has(key))
                        continue;
                    if (entry.btn && !entry.btn.is_destroyed?.() && entry.btn.visible && entry.btn.mapped)
                        nextPositions.set(key, Number.isFinite(entry.btn.x) ? entry.btn.x : 0);
                }

                const deltas = Motion.computeFlipDeltas(prevPositions, nextPositions);
                for (const [key, dx] of deltas.entries()) {
                    const entry = this._entryMap.get(key);
                    if (!entry?.btn || entry.btn.is_destroyed?.())
                        continue;
                    entry.btn.remove_all_transitions?.();
                    entry.btn.translation_x = dx;
                    Motion.animateMorph(entry.btn, { translation_x: 0 });
                }

                this._barContainer?.commitAppsIslandWidthMorph?.();
                this.syncIconGeometries();
                return GLib.SOURCE_REMOVE;
            });
        } else {
            this.syncIconGeometries();
        }
    }

    updateIndicators() {
        if (this._destroyed || this._indUpdateIdleId)
            return;
        this._indUpdateIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._indUpdateIdleId = 0;
            if (this._destroyed)
                return GLib.SOURCE_REMOVE;
            const indStyle = this._settings.get_string('indicator-style');
            const position = this._effectivePosition();
            const focusApp = Shell.WindowTracker.get_default()?.focus_app || null;
            for (const entry of this._entries)
                this._renderIndicatorBox(entry, focusApp, indStyle, position);
            return GLib.SOURCE_REMOVE;
        });
    }

    updateButtonRadii() {
        if (this._destroyed)
            return;
        const specs = this._specs();
        const innerRadius = this._innerRadius(specs);
        const btnStyle = this._buttonStyle(specs, innerRadius);
        for (const entry of this._entries)
            entry.btn.set_style(btnStyle);
        if (this._appsBtn)
            this._appsBtn.set_style(btnStyle);
        for (const child of this._utilBox.get_children?.() || []) {
            if (typeof child.set_style === 'function')
                child.set_style(btnStyle);
        }
        this.reconcileOverflow();
    }

    updateIconSizes() {
        if (this._destroyed)
            return;
        const specs = this._specs();
        const innerRadius = this._innerRadius(specs);
        const btnStyle = this._buttonStyle(specs, innerRadius);
        const binStyle = `width: ${specs.iconSize}px; height: ${specs.iconSize}px;`;

        for (const entry of this._entries) {
            entry._appliedIconSize = specs.iconSize;
            entry.btn.set_style(btnStyle);
            entry.iconBin.set_style(binStyle);
            entry.iconBin.set_child(entry.app.create_icon_texture(specs.iconSize));
        }

        if (this._appsBtn) {
            this._appsBtn.set_style(btnStyle);
            const ico = this._appsBtn.get_child();
            if (ico && 'icon_size' in ico)
                ico.icon_size = specs.utilIconSize;
        }
        this.updateUtilities();
        this.reconcileOverflow();
        this.syncIconGeometries();
    }

    updateAppsButtonVisibility(hasSadeemMenu) {
        const panelInd = Main.panel?.statusArea?.['sadeem-menu'];
        const hasMenuAnywhere = Boolean(hasSadeemMenu) || Boolean(panelInd && !panelInd.is_destroyed?.() && !panelInd.container?.is_destroyed?.());
        this._hasSadeemMenu = hasMenuAnywhere;
        if (this._appsBtn) {
            // Hide default 9-dots launcher whenever Sadeem Menu is active (in bar OR top panel in Dock mode)
            this._appsBtn.visible = !this._hasSadeemMenu && this._settings.get_boolean('show-apps-button');
        }
        this.reconcileOverflow();
        this.syncIconGeometries();
    }

    _toggleShowDesktop() {
        const ws = global.workspace_manager?.get_active_workspace?.();
        if (!ws)
            return;
        const wins = ws.list_windows().filter((w) =>
            !w.is_skip_taskbar?.() &&
            w.can_minimize?.() &&
            w.get_window_type?.() === Meta.WindowType.NORMAL
        );
        const unminimized = wins.filter((w) => !w.minimized);
        if (!this._showDesktopMinimized)
            this._showDesktopMinimized = new Set();
        if (unminimized.length > 0) {
            this._showDesktopMinimized.clear();
            for (const w of unminimized) {
                const wid = typeof w.get_id === 'function' ? w.get_id() : w;
                this._showDesktopMinimized.add(wid);
                w.minimize();
            }
        } else {
            const tracked = wins.filter((w) => {
                const wid = typeof w.get_id === 'function' ? w.get_id() : w;
                return this._showDesktopMinimized.has(wid);
            });
            const toRestore = tracked.length > 0 ? tracked : wins;
            this._showDesktopMinimized.clear();
            for (const w of toRestore)
                w.unminimize();
        }
    }

    updateUtilities() {
        if (this._destroyed)
            return;
        this._utilBox.destroy_all_children();
        const specs = this._specs();
        const innerRadius = this._innerRadius(specs);
        const labels = this._labels();
        const showTrash = this._settings.get_boolean('show-trash');
        const showDesktop = this._settings.get_boolean('show-desktop');
        const utilStyle = this._buttonStyle(specs, innerRadius);

        if (showTrash) {
            const trashBtn = new St.Button({
                style_class: 'sadeem-bar-util-btn',
                style: utilStyle,
                reactive: true,
                can_focus: true,
                track_hover: true,
                button_mask: St.ButtonMask.PRIMARY,
                y_align: Clutter.ActorAlign.CENTER,
            });
            trashBtn.set_child(new St.Icon({
                icon_name: 'user-trash-symbolic',
                icon_size: specs.utilIconSize,
            }));
            trashBtn.connect('clicked', () => {
                this.hideTooltip();
                try {
                    Gio.AppInfo.launch_default_for_uri('trash:///', null);
                } catch (_e) {}
            });
            this._attachTooltip(trashBtn, () => labels.trash);
            this._utilBox.add_child(trashBtn);
        }

        if (showDesktop) {
            const deskBtn = new St.Button({
                style_class: 'sadeem-bar-util-btn',
                style: utilStyle,
                reactive: true,
                can_focus: true,
                track_hover: true,
                button_mask: St.ButtonMask.PRIMARY,
                y_align: Clutter.ActorAlign.CENTER,
            });
            deskBtn.set_child(new St.Icon({
                icon_name: 'user-desktop-symbolic',
                icon_size: specs.utilIconSize,
            }));
            deskBtn.connect('clicked', () => {
                this.hideTooltip();
                this._toggleShowDesktop();
            });
            this._attachTooltip(deskBtn, () => labels.showDesktop);
            this._utilBox.add_child(deskBtn);
        }

        const hasUtils = showTrash || showDesktop;
        this._utilBox.visible = hasUtils;
        this._sep.visible = hasUtils;
        this.reconcileOverflow();
        this.syncIconGeometries();
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;

        this.hideTooltip();
        this._windowPreviews?.hideImmediate?.();
        this._cancelFlipIdle();
        if (this._rebuildTimerId) {
            try {
                GLib.source_remove(this._rebuildTimerId);
            } catch (_e) {}
            this._rebuildTimerId = 0;
        }
        if (this._allocGeomTimerId) {
            try {
                GLib.source_remove(this._allocGeomTimerId);
            } catch (_e) {}
            this._allocGeomTimerId = 0;
        }
        if (this._indUpdateIdleId) {
            try {
                GLib.source_remove(this._indUpdateIdleId);
            } catch (_e) {}
            this._indUpdateIdleId = 0;
        }
        if (this._geomIdleId) {
            try {
                GLib.source_remove(this._geomIdleId);
            } catch (_e) {}
            this._geomIdleId = 0;
        }
        for (const tid of this._windowGeomTimerIds) {
            try {
                GLib.source_remove(tid);
            } catch (_e) {}
        }
        this._windowGeomTimerIds.clear();

        this._clearMenus();
        for (const id of this._menuDestroyIdleIds) {
            try {
                GLib.source_remove(id);
            } catch (_e) {}
        }
        this._menuDestroyIdleIds.clear();

        for (const ws of [...this._wsSignals.keys()])
            this._unwatchWorkspace(ws);
        this._wsSignals.clear();

        for (const item of this._signals) {
            try {
                if (item.obj && item.id)
                    item.obj.disconnect(item.id);
            } catch (_e) {}
        }
        this._signals = [];

        this._clearAllIconGeometries();
        for (const entry of this._exitingEntries.values()) {
            try {
                entry?.btn?.remove_all_transitions?.();
                if (entry?.btn && !entry.btn.is_destroyed?.())
                    entry.btn.destroy();
            } catch (_e) {}
        }
        this._exitingEntries.clear();
        this._entryMap.clear();
        this._entries = [];

        if (this._tooltip) {
            try {
                this._tooltip.destroy();
            } catch (_e) {}
            this._tooltip = null;
        }
        this._ifaceSettings = null;
    }
}
