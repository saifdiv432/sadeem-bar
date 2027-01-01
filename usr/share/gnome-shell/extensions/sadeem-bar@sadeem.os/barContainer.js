// barContainer.js - Full-width St.Bin chrome wrapper (struts in all modes), inner _rootRow centering & separator tracking
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {
    computeBarGeometrySpecs,
    computeCornerPeekTranslationX,
    computeCornerRadius,
    computeEdgeMargin,
    computeEffectiveOpacity,
    computeEffectivePosition,
    computeInnerButtonRadius,
    computeOuterPadding,
    computeSurfaceBorderCss,
} from './barUtils.js';
import * as I18n from './i18n.js';
import * as Motion from './motion.js';

export {
    computeBarGeometrySpecs,
    computeCornerPeekTranslationX,
    computeCornerRadius,
    computeEdgeMargin,
    computeEffectiveOpacity,
    computeEffectivePosition,
    computeInnerButtonRadius,
    computeOuterPadding,
    computeSurfaceBorderCss,
};

let _sharedUnredirectRefCount = 0;

export class BarContainer {
    constructor(settings, onGeometryChanged = null, options = {}) {
        this._settings = settings;
        this._onGeometryChanged = onGeometryChanged;
        const primaryIdx = Main.layoutManager?.primaryIndex ?? 0;
        this._monitorIndex = Number.isInteger(options?.monitorIndex) ? options.monitorIndex : primaryIdx;
        this._isPrimary = options?.isPrimary !== undefined
            ? Boolean(options.isPrimary)
            : (this._monitorIndex === primaryIdx);
        this._signals = [];
        this._sysChildVisSignals = new Map();
        this._regionsIdleId = 0;
        this._clockPeekIdleId = 0;
        this._startHiddenWithAnchor = false;
        this._visibilityMode = this._settings?.get_string?.('visibility-mode') || 'always';
        this._hideCornerMode = this._settings?.get_string?.('hide-corner-mode') || 'none';
        this._inFullscreen = false;
        this._activeCornerPeekMode = 'none';
        this._isBarHidden = false;
        this._isWindowNear = false;
        this._unredirectInhibited = false;
        this._outerHeight = 56;
        this._lastFullRowWidth = 0;
        this._onCornerPeekSettled = null;
        this._cachedRestingRect = null;
        this._cachedStyleCtx = null;
        this._lastRegionState = null;
        this._lastScrollUs = 0;
        this._lastLayoutMode = null;
        this._prevAppsBgWidth = 0;
        this._modeCrossfadeClone = null;
        this._chromeDestroyId = 0;
        this._destroyed = false;

        this._ifaceSettings = null;
        try {
            this._ifaceSettings = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
        } catch (_e) {}

        // Outer full-width edge-flush St.Bin chrome wrapper: MUST stay FILL in all 3 modes so Mutter measures struts reliably
        this._chrome = new St.Bin({
            name: 'sadeemBarOuterWrapper',
            style_class: 'sadeem-bar-outer',
            reactive: false,
            can_focus: false,
            y_align: Clutter.ActorAlign.FILL,
            x_align: Clutter.ActorAlign.FILL,
        });

        this._rootRow = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            style_class: 'sadeem-bar-row',
            reactive: false,
            x_expand: false,
            x_align: Clutter.ActorAlign.CENTER,
            y_expand: false,
        });

        // Independent background layers inside Clutter.BinLayout islands so GPU width/shape morphs
        // run via scale_x on the background layer without stretching icons/text or causing per-frame relayouts
        this._appsIsland = new St.Widget({
            layout_manager: new Clutter.BinLayout(),
            style_class: 'sadeem-bar-island sadeem-bar-apps-island',
            reactive: true,
            track_hover: true,
            x_expand: false,
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._appsBgLayer = new St.Widget({
            style_class: 'sadeem-bar-bg-layer sadeem-bar-apps-bg',
            reactive: false,
            x_expand: true,
            y_expand: true,
        });

        this._appsContent = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            style_class: 'sadeem-bar-island-content sadeem-bar-apps-content',
            reactive: false,
            x_expand: true,
            y_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._startSlot = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            style_class: 'sadeem-bar-start-slot',
            reactive: true,
            clip_to_allocation: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._iconsHost = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            style_class: 'sadeem-bar-icons-host',
            reactive: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._appsContent.add_child(this._startSlot);
        this._appsContent.add_child(this._iconsHost);
        this._appsIsland.add_child(this._appsBgLayer);
        this._appsIsland.add_child(this._appsContent);

        this._panelSpacer = new St.Widget({
            x_expand: false,
            reactive: true,
        });

        this._systemIsland = new St.Widget({
            layout_manager: new Clutter.BinLayout(),
            style_class: 'sadeem-bar-island sadeem-bar-system-island',
            reactive: true,
            track_hover: true,
            x_expand: false,
            x_align: Clutter.ActorAlign.END,
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._systemBgLayer = new St.Widget({
            style_class: 'sadeem-bar-bg-layer sadeem-bar-system-bg',
            reactive: false,
            x_expand: true,
            y_expand: true,
        });

        this._systemContent = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            style_class: 'sadeem-bar-island-content sadeem-bar-system-content',
            reactive: false,
            x_expand: true,
            y_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        // 3 ordered sub-slots inside _systemIsland with clean vertical dividers between populated visible slots
        this._trayExtBox = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            style_class: 'sadeem-bar-system-tray sadeem-bar-tray-ext',
            reactive: true,
            x_expand: false,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._sysSep1 = new St.Widget({
            style_class: 'sadeem-bar-sys-sep',
            y_align: Clutter.ActorAlign.CENTER,
            visible: false,
        });
        this._dateSlot = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            style_class: 'sadeem-bar-system-tray sadeem-bar-date-slot',
            reactive: true,
            x_expand: false,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._sysSep2 = new St.Widget({
            style_class: 'sadeem-bar-sys-sep',
            y_align: Clutter.ActorAlign.CENTER,
            visible: false,
        });
        this._quickSettingsSlot = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            style_class: 'sadeem-bar-system-tray sadeem-bar-qs-slot',
            reactive: true,
            x_expand: false,
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._systemContent.add_child(this._trayExtBox);
        this._systemContent.add_child(this._sysSep1);
        this._systemContent.add_child(this._dateSlot);
        this._systemContent.add_child(this._sysSep2);
        this._systemContent.add_child(this._quickSettingsSlot);
        this._systemIsland.add_child(this._systemBgLayer);
        this._systemIsland.add_child(this._systemContent);

        this._rootRow.add_child(this._appsIsland);
        this._rootRow.add_child(this._panelSpacer);
        this._rootRow.add_child(this._systemIsland);
        this._chrome.set_child(this._rootRow);

        const initialWantsStruts = this._visibilityMode === 'always';
        Main.layoutManager.addChrome(this._chrome, {
            affectsStruts: initialWantsStruts,
            trackFullscreen: true,
        });

        this._bindSignals();
    }

    get startContainer() {
        return this._startSlot;
    }

    get appsContainer() {
        return this._iconsHost;
    }

    get rootRowActor() {
        return this._rootRow;
    }

    get appsIslandActor() {
        return this._appsIsland;
    }

    get systemIslandActor() {
        return this._systemIsland;
    }

    getSystemIslandPreferredWidth() {
        if (!this._isAlive() || !this._systemIsland?.visible)
            return 0;
        let w = 0;
        try {
            const [, prefW] = this._systemIsland.get_preferred_width(-1);
            if (Number.isFinite(prefW) && prefW > 0)
                w = Math.round(prefW);
        } catch (_e) {}
        if (w <= 0)
            w = Math.round(this._systemIsland.width || 0);
        // Reserve a safe floor when primary system island is visible before first allocation
        return Math.max(w, this._isPrimary ? 240 : 0);
    }

    getStartSlotPreferredWidth() {
        if (!this._isAlive() || !this._startSlot?.visible || this._startHiddenWithAnchor)
            return 0;
        let w = 0;
        try {
            const [, prefW] = this._startSlot.get_preferred_width(-1);
            if (Number.isFinite(prefW) && prefW > 0)
                w = Math.round(prefW);
        } catch (_e) {}
        if (w <= 0)
            w = Math.round(this._startSlot.width || 0);
        return w;
    }

    get trayExtContainer() {
        return this._trayExtBox;
    }

    get dateContainer() {
        return this._dateSlot;
    }

    get quickSettingsContainer() {
        return this._quickSettingsSlot;
    }

    get panelTargets() {
        return {
            startContainer: this._startSlot,
            appsIsland: this._appsIsland,
            trayExtContainer: this._trayExtBox,
            dateContainer: this._dateSlot,
            quickSettingsContainer: this._quickSettingsSlot,
        };
    }

    get chromeActor() {
        return this._chrome;
    }

    get activeCornerPeekMode() {
        return this._activeCornerPeekMode;
    }

    setOnCornerPeekSettled(cb) {
        this._onCornerPeekSettled = typeof cb === 'function' ? cb : null;
    }

    _cancelClockPeekIdle() {
        if (this._clockPeekIdleId) {
            try {
                GLib.source_remove(this._clockPeekIdleId);
            } catch (_e) {}
            this._clockPeekIdleId = 0;
        }
    }

    _isAlive() {
        return !this._destroyed &&
            Boolean(this._chrome && !this._chrome.is_destroyed?.()) &&
            Boolean(this._rootRow && !this._rootRow.is_destroyed?.()) &&
            Boolean(this._appsIsland && !this._appsIsland.is_destroyed?.()) &&
            Boolean(this._systemIsland && !this._systemIsland.is_destroyed?.());
    }

    _getMonitor() {
        const lm = Main.layoutManager;
        if (!lm)
            return null;
        if (Array.isArray(lm.monitors) && this._monitorIndex >= 0 && this._monitorIndex < lm.monitors.length)
            return lm.monitors[this._monitorIndex] || lm.primaryMonitor;
        return lm.primaryMonitor || null;
    }

    _watchSystemChildVisibility(child) {
        if (!child || child.is_destroyed?.() || this._sysChildVisSignals.has(child))
            return;
        const visId = child.connect('notify::visible', () => this._syncSystemSeparators());
        this._sysChildVisSignals.set(child, visId);
    }

    _unwatchSystemChildVisibility(child) {
        const visId = this._sysChildVisSignals.get(child);
        if (visId && child && !child.is_destroyed?.()) {
            try {
                child.disconnect(visId);
            } catch (_e) {}
        }
        this._sysChildVisSignals.delete(child);
    }

    _disconnectAllSignals() {
        for (const child of [...this._sysChildVisSignals.keys()])
            this._unwatchSystemChildVisibility(child);
        this._sysChildVisSignals.clear();

        for (const item of this._signals) {
            try {
                if (item.obj && item.id)
                    item.obj.disconnect(item.id);
            } catch (_e) {}
        }
        this._signals = [];
    }

    _bindSignals() {
        if (this._ifaceSettings) {
            const csId = this._ifaceSettings.connect('changed::color-scheme', () => this._applyVisualStyle());
            this._signals.push({ obj: this._ifaceSettings, id: csId });
        }
        if (global.stage) {
            const dirId = global.stage.connect('notify::text-direction', () => this.updateLayout());
            this._signals.push({ obj: global.stage, id: dirId });
        }
        const rowWidthId = this._rootRow.connect('notify::width', () => {
            if (!this._isAlive() || !this._isBarHidden || this._activeCornerPeekMode === 'none')
                return;
            if (this._systemIsland.has_transitions?.())
                return;
            const targetTx = this._computeCornerPeekTargetTx();
            if (Math.abs((this._systemIsland.translation_x || 0) - targetTx) > 1)
                this._systemIsland.translation_x = targetTx;
        });
        this._signals.push({ obj: this._rootRow, id: rowWidthId });
        let lastSysW = -1;
        const sysWidthId = this._systemIsland.connect('notify::width', () => {
            if (!this._isAlive())
                return;
            const curW = Math.round(this._systemIsland.width || 0);
            if (curW === lastSysW)
                return;
            lastSysW = curW;
            if (typeof this._onGeometryChanged === 'function') {
                try {
                    this._onGeometryChanged();
                } catch (_e) {}
            }
        });
        this._signals.push({ obj: this._systemIsland, id: sysWidthId });
        // Switch workspaces when scrolling over empty bar area or apps island (system island untouched for volume scroll)
        for (const scrollActor of [this._panelSpacer, this._appsIsland]) {
            const scId = scrollActor.connect('scroll-event', (_a, event) => this._onBarScroll(event));
            this._signals.push({ obj: scrollActor, id: scId });
        }
        for (const slot of [this._trayExtBox, this._dateSlot, this._quickSettingsSlot]) {
            for (const ch of slot.get_children?.() || [])
                this._watchSystemChildVisibility(ch);
            const addId = slot.connect('child-added', (_box, child) => {
                this._watchSystemChildVisibility(child);
                this._syncSystemSeparators();
            });
            const remId = slot.connect('child-removed', (_box, child) => {
                this._unwatchSystemChildVisibility(child);
                this._syncSystemSeparators();
            });
            this._signals.push({ obj: slot, id: addId }, { obj: slot, id: remId });
        }
        if (this._chrome) {
            this._chromeDestroyId = this._chrome.connect('destroy', () => {
                this._chromeDestroyId = 0;
                this._destroyed = true;
                if (this._regionsIdleId) {
                    try {
                        GLib.source_remove(this._regionsIdleId);
                    } catch (_e) {}
                    this._regionsIdleId = 0;
                }
                if (this._clockPeekIdleId) {
                    try {
                        GLib.source_remove(this._clockPeekIdleId);
                    } catch (_e) {}
                    this._clockPeekIdleId = 0;
                }
                this._disconnectAllSignals();
                this._setUnredirectInhibited(false);
                this._chrome = null;
            });
        }
    }

    _hasVisibleChildren(box) {
        if (!box || box.is_destroyed?.())
            return false;
        const children = box.get_children?.() || [];
        return children.some((c) => c && !c.is_destroyed?.() && c.visible !== false);
    }

    _isClockCornerPeekActive() {
        return this._isBarHidden && this._activeCornerPeekMode === 'clock';
    }

    _syncSystemSeparators() {
        if (!this._isAlive())
            return;
        if (this._isClockCornerPeekActive()) {
            this._sysSep1.visible = false;
            this._sysSep2.visible = false;
            return;
        }
        const hasTray = this._hasVisibleChildren(this._trayExtBox);
        const hasDate = this._hasVisibleChildren(this._dateSlot);
        const hasQs = this._hasVisibleChildren(this._quickSettingsSlot);

        this._sysSep1.visible = hasTray && (hasDate || hasQs);
        this._sysSep2.visible = hasDate && hasQs;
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

    _scheduleRegionUpdate() {
        if (this._regionsIdleId) {
            try {
                GLib.source_remove(this._regionsIdleId);
            } catch (_e) {}
            this._regionsIdleId = 0;
        }
        if (this._clockPeekIdleId) {
            try {
                GLib.source_remove(this._clockPeekIdleId);
            } catch (_e) {}
            this._clockPeekIdleId = 0;
        }
        this._regionsIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._regionsIdleId = 0;
            if (!this._isAlive())
                return GLib.SOURCE_REMOVE;

            const tracked = this._findChromeRecord();
            const affectsStruts = tracked && 'affectsStruts' in tracked ? Boolean(tracked.affectsStruts) : true;
            const [cx, cy] = this._chrome.get_position?.() || [0, 0];
            const [cw, ch] = this._chrome.get_size?.() || [0, 0];
            const prev = this._lastRegionState;
            const changed = !prev ||
                prev.x !== cx ||
                prev.y !== cy ||
                prev.width !== cw ||
                prev.height !== ch ||
                prev.affectsStruts !== affectsStruts;

            if (changed) {
                this._lastRegionState = { x: cx, y: cy, width: cw, height: ch, affectsStruts };
                try {
                    if (typeof Main.layoutManager?._queueUpdateRegions === 'function')
                        Main.layoutManager._queueUpdateRegions();
                } catch (_e) {}
            }
            if (typeof this._onGeometryChanged === 'function') {
                try {
                    this._onGeometryChanged();
                } catch (_e) {}
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    _applySurfaceStylesOnly() {
        if (!this._isAlive() || !this._cachedStyleCtx)
            return;
        const c = this._cachedStyleCtx;
        const opacity = this._settings.get_double('opacity');
        const dynamicOpacity = this._settings.get_boolean('dynamic-opacity');
        const effectiveOpacity = computeEffectiveOpacity(opacity, dynamicOpacity, this._isWindowNear);
        const alpha = effectiveOpacity.toFixed(2);
        const bgColor = c.dark
            ? `rgba(30, 30, 34, ${alpha})`
            : `rgba(247, 247, 250, ${alpha})`;

        if (c.layoutMode === 'panel' && this._activeCornerPeekMode === 'none') {
            this._appsBgLayer.set_style('background-color: transparent; border: none; box-shadow: none; border-radius: 0px;');
            this._appsContent.set_style(`padding: 0; ${c.appsSpacingCss}`);
            this._appsIsland.set_style('background-color: transparent; border: none; box-shadow: none; padding: 0;');
            this._systemBgLayer.set_style('background-color: transparent; border: none; box-shadow: none; border-radius: 0px;');
            this._systemContent.set_style('padding: 0;');
            this._systemIsland.set_style('background-color: transparent; border: none; box-shadow: none; padding: 0;');
            this._rootRow.set_style(
                `background-color: ${bgColor}; ` +
                `${c.surfaceBorderCss} ` +
                `${c.shadowCss} ` +
                `${c.panelMaxWidthCss}` +
                `color: ${c.textColor}; ` +
                `height: ${c.barHeight}px; ` +
                `padding: 0 ${c.islandHPad}px;`
            );
        } else if (c.layoutMode === 'panel' && this._activeCornerPeekMode !== 'none') {
            this._rootRow.set_style(
                `background-color: transparent; border: none; box-shadow: none; ` +
                `${c.panelMaxWidthCss}` +
                `height: ${c.barHeight}px; padding: 0 ${c.islandHPad}px;`
            );
            this._appsBgLayer.set_style('background-color: transparent; border: none; box-shadow: none; border-radius: 0px;');
            this._appsContent.set_style(`padding: 0; ${c.appsSpacingCss}`);
            this._appsIsland.set_style('background-color: transparent; border: none; box-shadow: none; padding: 0;');
            const cornerBorderCss = c.cornerIslandBorderCss || c.surfaceBorderCss;
            this._systemBgLayer.set_style(
                `background-color: ${bgColor}; ` +
                `${cornerBorderCss} ` +
                `${c.shadowCss}`
            );
            this._systemContent.set_style(`color: ${c.textColor}; height: ${c.barHeight}px; padding: 0 8px;`);
            this._systemIsland.set_style(`background-color: transparent; border: none; box-shadow: none; color: ${c.textColor}; height: ${c.barHeight}px;`);
        } else {
            this._rootRow.set_style(
                `background-color: transparent; border: none; box-shadow: none; padding: 0; ` +
                `spacing: 12px; height: ${c.barHeight}px; max-width: ${c.maxRowWidth}px;`
            );
            const baseBgLayer =
                `background-color: ${bgColor}; ` +
                `${c.surfaceBorderCss} ` +
                `${c.shadowCss}`;
            this._appsBgLayer.set_style(baseBgLayer);
            this._appsContent.set_style(`color: ${c.textColor}; height: ${c.barHeight}px; padding: 0 ${c.islandHPad}px; ${c.appsSpacingCss}`);
            this._appsIsland.set_style(`background-color: transparent; border: none; box-shadow: none; color: ${c.textColor}; height: ${c.barHeight}px;`);

            this._systemBgLayer.set_style(baseBgLayer);
            this._systemContent.set_style(`color: ${c.textColor}; height: ${c.barHeight}px; padding: 0 8px;`);
            this._systemIsland.set_style(`background-color: transparent; border: none; box-shadow: none; color: ${c.textColor}; height: ${c.barHeight}px;`);
        }
    }

    beginAppsIslandWidthMorph() {
        if (!this._isAlive() || !this._appsIsland?.mapped) {
            this._prevAppsBgWidth = 0;
            return;
        }
        const layoutMode = this._settings.get_string('layout-mode');
        if (layoutMode === 'panel') {
            this._prevAppsBgWidth = 0;
            return;
        }
        this._prevAppsBgWidth = Math.round(this._appsIsland.width || 0);
    }

    commitAppsIslandWidthMorph() {
        if (!this._isAlive() || this._prevAppsBgWidth <= 1) {
            this._prevAppsBgWidth = 0;
            return;
        }
        const prevW = this._prevAppsBgWidth;
        this._prevAppsBgWidth = 0;
        const layoutMode = this._settings.get_string('layout-mode');
        if (layoutMode === 'panel')
            return;
        let nextW = 0;
        try {
            const [, prefW] = this._appsIsland.get_preferred_width(-1);
            if (Number.isFinite(prefW) && prefW > 0)
                nextW = Math.round(prefW);
        } catch (_e) {}
        if (nextW <= 0)
            nextW = Math.round(this._appsIsland.width || 0);
        Motion.animateSurfaceWidthMorph(this._appsBgLayer, prevW, nextW, { pivotX: 0.5 });
    }

    _destroyModeCrossfadeClone() {
        if (this._modeCrossfadeClone) {
            try {
                this._modeCrossfadeClone.remove_all_transitions?.();
                if (!this._modeCrossfadeClone.is_destroyed?.())
                    this._modeCrossfadeClone.destroy();
            } catch (_e) {}
            this._modeCrossfadeClone = null;
        }
    }

    updateOpacityOnly() {
        if (!this._isAlive())
            return;
        if (!this._cachedStyleCtx) {
            this._applyVisualStyle();
            return;
        }
        this._applySurfaceStylesOnly();
    }

    _applyVisualStyle() {
        if (!this._isAlive())
            return;

        const layoutMode = this._settings.get_string('layout-mode');
        const position = computeEffectivePosition(layoutMode, this._settings.get_string('position'));
        const floating = this._settings.get_boolean('floating');
        const floatingMargin = this._settings.get_int('floating-margin');
        const cornerPreset = this._settings.get_string('corner-radius-preset');
        const cornerCustom = this._settings.get_int('corner-radius-custom');
        const iconSize = this._settings.get_int('icon-size');

        const { barHeight, islandHPad } = computeBarGeometrySpecs(iconSize, cornerPreset);
        const pad = computeOuterPadding(layoutMode, position, floating, floatingMargin);
        const radiusPx = computeCornerRadius(cornerPreset, cornerCustom, layoutMode, barHeight);

        this._chrome.set_style(
            `padding-top: ${pad.top}px; ` +
            `padding-bottom: ${pad.bottom}px; ` +
            `padding-left: ${pad.left}px; ` +
            `padding-right: ${pad.right}px;`
        );

        const dark = this._isDarkMode();
        const borderColor = dark
            ? 'rgba(255, 255, 255, 0.08)'
            : 'rgba(0, 0, 0, 0.08)';
        const textColor = dark ? '#f8fafc' : '#0f172a';
        const shadowCss = floating
            ? (dark
                ? 'box-shadow: 0 8px 24px rgba(0, 0, 0, 0.42);'
                : 'box-shadow: 0 6px 20px rgba(0, 0, 0, 0.12);')
            : 'box-shadow: none;';
        const surfaceBorderCss = computeSurfaceBorderCss(
            layoutMode,
            position,
            floating,
            radiusPx,
            borderColor,
            barHeight,
        );
        const cornerIslandRadius = computeCornerRadius(cornerPreset, cornerCustom, 'islands', barHeight);
        const cornerIslandBorderCss = computeSurfaceBorderCss(
            'islands',
            position,
            floating,
            cornerIslandRadius,
            borderColor,
            barHeight,
        );

        const mon = this._getMonitor();
        const maxRowWidth = mon ? Math.max(320, mon.width - 16) : 1920;

        for (const actor of [this._rootRow, this._appsIsland, this._systemIsland]) {
            actor.remove_style_class_name('sadeem-bar-dark');
            actor.remove_style_class_name('sadeem-bar-light');
            actor.add_style_class_name(dark ? 'sadeem-bar-dark' : 'sadeem-bar-light');
        }

        const appsSpacingCss = (!this._startSlot.visible || this._startHiddenWithAnchor)
            ? 'spacing: 0px; '
            : 'spacing: 5px; ';
        const panelMaxWidthCss = floating && mon ? `max-width: ${maxRowWidth}px; ` : '';

        this._cachedStyleCtx = {
            layoutMode,
            dark,
            textColor,
            shadowCss,
            surfaceBorderCss,
            cornerIslandBorderCss,
            barHeight,
            islandHPad,
            maxRowWidth,
            panelMaxWidthCss,
            appsSpacingCss,
        };
        this._applySurfaceStylesOnly();

        this._syncSystemSeparators();
        this._positionChrome(layoutMode, position, floating, barHeight, pad);
        if (this._visibilityMode === 'always')
            this._scheduleRegionUpdate();
    }

    _positionChrome(layoutMode, position, floating, barHeight, pad) {
        if (!this._isAlive())
            return;
        const mon = this._getMonitor();
        if (!mon)
            return;

        const borderPx = floating ? 2 : 1;
        const outerHeight = barHeight + borderPx + pad.top + pad.bottom;
        this._outerHeight = outerHeight;
        const posY = position === 'top'
            ? mon.y
            : mon.y + mon.height - outerHeight;

        this._chrome.set_position(mon.x, posY);
        this._chrome.set_size(mon.width, outerHeight);
        this._chrome.queue_relayout();

        this._cachedRestingRect = {
            monX: mon.x,
            monY: mon.y,
            monWidth: mon.width,
            monHeight: mon.height,
            y: posY,
            height: outerHeight,
            padLeft: pad.left,
            padRight: pad.right,
            layoutMode,
            position,
        };
    }

    _onBarScroll(event) {
        if (this._destroyed || this._settings.get_string('scroll-action') !== 'switch-workspace')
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

        const wsMgr = global.workspace_manager;
        if (!wsMgr)
            return Clutter.EVENT_PROPAGATE;
        const cur = wsMgr.get_active_workspace_index();
        const count = wsMgr.get_n_workspaces();
        const nextIdx = Math.max(0, Math.min(count - 1, cur + delta));
        if (nextIdx !== cur)
            wsMgr.get_workspace_by_index(nextIdx)?.activate(global.get_current_time?.() || 0);
        return Clutter.EVENT_STOP;
    }

    _findChromeRecord() {
        const lm = Main.layoutManager;
        if (!lm || !this._chrome)
            return null;
        if (typeof lm._findChrome === 'function') {
            try {
                const rec = lm._findChrome(this._chrome);
                if (rec)
                    return rec;
            } catch (_e) {}
        }
        if (typeof lm._findActor === 'function' && Array.isArray(lm._trackedActors)) {
            try {
                const idx = lm._findActor(this._chrome);
                if (idx >= 0)
                    return lm._trackedActors[idx] || null;
            } catch (_e) {}
        }
        if (Array.isArray(lm._trackedActors))
            return lm._trackedActors.find((r) => r?.actor === this._chrome) || null;
        return null;
    }

    _setUnredirectInhibited(inhibit) {
        const want = Boolean(inhibit);
        if (want === this._unredirectInhibited)
            return;
        try {
            if (want) {
                if (_sharedUnredirectRefCount === 0) {
                    if (typeof global.compositor?.disable_unredirect === 'function')
                        global.compositor.disable_unredirect();
                    else if (typeof Meta.disable_unredirect_for_display === 'function')
                        Meta.disable_unredirect_for_display(global.display);
                }
                _sharedUnredirectRefCount += 1;
                this._unredirectInhibited = true;
            } else {
                _sharedUnredirectRefCount = Math.max(0, _sharedUnredirectRefCount - 1);
                if (_sharedUnredirectRefCount === 0) {
                    if (typeof global.compositor?.enable_unredirect === 'function')
                        global.compositor.enable_unredirect();
                    else if (typeof Meta.enable_unredirect_for_display === 'function')
                        Meta.enable_unredirect_for_display(global.display);
                }
                this._unredirectInhibited = false;
            }
        } catch (_e) {
            this._unredirectInhibited = false;
        }
    }

    _getEffectiveHideCornerMode() {
        if (this._inFullscreen || !this._isPrimary || this._visibilityMode === 'always')
            return 'none';
        const layoutMode = this._settings.get_string('layout-mode');
        if (layoutMode === 'dock' || !this._systemIsland?.visible)
            return 'none';
        if (this._hideCornerMode === 'system-island')
            return 'system-island';
        if (this._hideCornerMode === 'clock' && this._hasVisibleChildren(this._dateSlot))
            return 'clock';
        return 'none';
    }

    _computeCornerPeekTargetTx() {
        const mon = this._getMonitor();
        if (!mon)
            return 0;
        const layoutMode = this._settings.get_string('layout-mode');
        if (layoutMode === 'panel' || layoutMode === 'dock')
            return 0;
        const floating = this._settings.get_boolean('floating');
        const floatingMargin = this._settings.get_int('floating-margin');
        const edgeGap = floating ? Math.max(0, Math.min(24, Math.round(floatingMargin || 0))) : 0;
        const isRtl = (this._chrome?.get_text_direction?.() === Clutter.TextDirection.RTL) ||
            (Clutter.get_default_text_direction() === Clutter.TextDirection.RTL) ||
            I18n.isRtl();

        let appsW = 0;
        try {
            if (this._appsIsland?.visible) {
                const [, prefW] = this._appsIsland.get_preferred_width(-1);
                if (Number.isFinite(prefW) && prefW > 0)
                    appsW = prefW;
            }
        } catch (_e) {}

        let sysW = 0;
        try {
            if (this._systemIsland?.visible) {
                const [, prefW] = this._systemIsland.get_preferred_width(-1);
                if (Number.isFinite(prefW) && prefW > 0)
                    sysW = prefW;
            }
        } catch (_e) {}

        const hasApps = this._appsIsland?.visible && appsW > 0;
        const rowWidth = Math.min(mon.width, Math.round(appsW + (hasApps ? 12 : 0) + sysW));
        return computeCornerPeekTranslationX({
            layoutMode,
            isRtl,
            monWidth: mon.width,
            rowWidth,
            edgeGap,
        });
    }

    getCornerPeekScreenRect() {
        if (!this._isAlive() || !this._isBarHidden || this._inFullscreen || this._activeCornerPeekMode === 'none')
            return null;
        if (!this._systemIsland?.visible)
            return null;
        const mon = this._getMonitor();
        if (!mon)
            return null;
        const layoutMode = this._settings.get_string('layout-mode');
        const position = computeEffectivePosition(layoutMode, this._settings.get_string('position'));
        const floating = this._settings.get_boolean('floating');
        const floatingMargin = this._settings.get_int('floating-margin');
        const edgeGap = floating ? Math.max(0, Math.min(24, Math.round(floatingMargin || 0))) : 0;
        const isRtl = (this._chrome?.get_text_direction?.() === Clutter.TextDirection.RTL) ||
            (Clutter.get_default_text_direction() === Clutter.TextDirection.RTL) ||
            I18n.isRtl();

        let sysW = 0;
        try {
            const [, prefW] = this._systemIsland.get_preferred_width(-1);
            if (Number.isFinite(prefW) && prefW > 0)
                sysW = Math.round(prefW);
        } catch (_e) {}
        if (sysW <= 0)
            sysW = Math.round(this._systemIsland.width || 0);
        if (sysW <= 0)
            return null;

        const barH = Math.max(44, this._cachedStyleCtx?.barHeight || 54);
        const outerH = Math.max(barH, this._outerHeight || 56);
        const y = position === 'top' ? mon.y : (mon.y + mon.height - outerH);
        const x = isRtl ? (mon.x + edgeGap) : (mon.x + mon.width - edgeGap - sysW);
        return { x, y, width: sysW, height: outerH };
    }

    setHideCornerMode(mode) {
        if (!this._isAlive())
            return;
        const nextMode = ['none', 'clock', 'system-island'].includes(mode) ? mode : 'none';
        if (nextMode === this._hideCornerMode)
            return;
        this._hideCornerMode = nextMode;
        if (this._isBarHidden)
            this.setHiddenState(true, true);
    }

    setFullscreen(inFullscreen) {
        if (!this._isAlive())
            return;
        const nextFs = Boolean(inFullscreen);
        if (nextFs === this._inFullscreen)
            return;
        this._inFullscreen = nextFs;
        if (this._isBarHidden)
            this.setHiddenState(true, true);
    }

    setVisibilityMode(visMode) {
        if (!this._isAlive())
            return;
        this._visibilityMode = visMode || 'always';
        const wantsStruts = this._visibilityMode === 'always';

        const tracked = this._findChromeRecord();
        if (tracked && 'affectsStruts' in tracked && tracked.affectsStruts !== wantsStruts) {
            tracked.affectsStruts = wantsStruts;
            this._scheduleRegionUpdate();
        }

        if (wantsStruts) {
            this._cancelClockPeekIdle();
            this._destroyModeCrossfadeClone();
            this._isBarHidden = false;
            this._activeCornerPeekMode = 'none';
            this._rootRow.remove_all_transitions?.();
            this._appsIsland.remove_all_transitions?.();
            this._systemIsland.remove_all_transitions?.();
            this._appsBgLayer.remove_all_transitions?.();
            this._systemBgLayer.remove_all_transitions?.();
            this._chrome.clip_to_allocation = false;
            this._panelSpacer.reactive = true;
            this._appsIsland.reactive = true;
            this._trayExtBox.visible = true;
            this._trayExtBox.opacity = 255;
            this._quickSettingsSlot.visible = true;
            this._quickSettingsSlot.opacity = 255;
            this._syncSystemSeparators();
            this._rootRow.visible = true;
            this._rootRow.translation_y = 0;
            this._rootRow.scale_y = 1.0;
            this._rootRow.opacity = 255;
            this._appsIsland.translation_y = 0;
            this._appsIsland.opacity = 255;
            this._appsBgLayer.scale_x = 1.0;
            this._systemIsland.translation_x = 0;
            this._systemIsland.opacity = 255;
            this._systemBgLayer.scale_x = 1.0;
            this._applySurfaceStylesOnly();
            this._setUnredirectInhibited(false);
        } else if (!this._isBarHidden) {
            this._setUnredirectInhibited(true);
        }
    }

    setHiddenState(hidden, immediate = false) {
        if (!this._isAlive())
            return;
        const nextHidden = Boolean(hidden) && this._visibilityMode !== 'always';
        const targetCornerMode = nextHidden ? this._getEffectiveHideCornerMode() : 'none';
        if (nextHidden === this._isBarHidden && targetCornerMode === this._activeCornerPeekMode && !immediate)
            return;

        const wasCornerPeek = this._activeCornerPeekMode !== 'none';
        const prevCornerMode = this._activeCornerPeekMode;
        this._isBarHidden = nextHidden;

        const layoutMode = this._settings.get_string('layout-mode');
        const position = computeEffectivePosition(layoutMode, this._settings.get_string('position'));
        const slideDist = Math.max(48, this._outerHeight + 8);
        const targetY = position === 'top' ? -slideDist : slideDist;
        const isRtl = (this._chrome?.get_text_direction?.() === Clutter.TextDirection.RTL) ||
            (Clutter.get_default_text_direction() === Clutter.TextDirection.RTL) ||
            I18n.isRtl();
        const cornerPivotX = isRtl ? 0.0 : 1.0;

        this._cancelClockPeekIdle();
        // Always stop active transitions and animate seamlessly from current actor state (no snapping!)
        this._rootRow.remove_all_transitions?.();
        this._appsIsland.remove_all_transitions?.();
        this._systemIsland.remove_all_transitions?.();
        this._appsBgLayer.remove_all_transitions?.();
        this._systemBgLayer.remove_all_transitions?.();

        if (nextHidden && targetCornerMode === 'none') {
            this._activeCornerPeekMode = 'none';
            this._trayExtBox.visible = true;
            this._trayExtBox.opacity = 255;
            this._quickSettingsSlot.visible = true;
            this._quickSettingsSlot.opacity = 255;
            this._syncSystemSeparators();
            this._panelSpacer.reactive = true;
            this._appsIsland.reactive = true;
            this._applySurfaceStylesOnly();

            if (immediate) {
                this._chrome.clip_to_allocation = false;
                this._appsIsland.translation_y = 0;
                this._appsIsland.opacity = 255;
                this._systemIsland.translation_x = 0;
                this._systemIsland.opacity = 255;
                this._systemBgLayer.scale_x = 1.0;
                this._rootRow.translation_y = targetY;
                this._rootRow.opacity = 0;
                this._rootRow.visible = false;
                this._setUnredirectInhibited(false);
                return;
            }
            Motion.animateHide(this._rootRow, {
                translation_y: targetY,
                opacity: 0,
            }, {
                onComplete: () => {
                    if (!this._isAlive())
                        return;
                    if (this._isBarHidden && this._activeCornerPeekMode === 'none') {
                        this._chrome.clip_to_allocation = false;
                        this._appsIsland.translation_y = 0;
                        this._appsIsland.opacity = 255;
                        this._systemIsland.translation_x = 0;
                        this._systemIsland.opacity = 255;
                        this._systemBgLayer.scale_x = 1.0;
                        this._rootRow.visible = false;
                        this._setUnredirectInhibited(false);
                    }
                },
            });
        } else if (nextHidden && targetCornerMode !== 'none') {
            const prevSysW = Math.round(this._systemIsland.width || 0);
            this._activeCornerPeekMode = targetCornerMode;
            this._rootRow.visible = true;
            this._rootRow.translation_y = 0;
            this._rootRow.opacity = 255;
            this._setUnredirectInhibited(true);
            this._chrome.clip_to_allocation = true;
            this._panelSpacer.reactive = false;
            this._appsIsland.reactive = false;

            const showFullSys = targetCornerMode === 'system-island';
            this._trayExtBox.visible = showFullSys;
            this._trayExtBox.opacity = showFullSys ? 255 : 0;
            this._quickSettingsSlot.visible = showFullSys;
            this._quickSettingsSlot.opacity = showFullSys ? 255 : 0;
            this._syncSystemSeparators();
            if (layoutMode === 'panel')
                this._applySurfaceStylesOnly();

            // Keep _systemIsland continuously visible (zero flash!) and morph width + translation smoothly
            this._systemIsland.opacity = 255;

            if (immediate) {
                this._appsIsland.translation_y = targetY;
                this._appsIsland.opacity = 0;
                this._systemIsland.translation_x = this._computeCornerPeekTargetTx();
                this._systemBgLayer.scale_x = 1.0;
                this._scheduleRegionUpdate();
                this._onCornerPeekSettled?.();
                return;
            }

            Motion.animateHide(this._appsIsland, {
                translation_y: targetY,
                opacity: 0,
            });

            if (showFullSys) {
                const targetTx = this._computeCornerPeekTargetTx();
                Motion.animateMorph(this._systemIsland, {
                    translation_x: targetTx,
                }, {
                    onComplete: () => {
                        if (!this._isAlive() || !this._isBarHidden)
                            return;
                        this._scheduleRegionUpdate();
                        this._onCornerPeekSettled?.();
                    },
                });
                return;
            }

            // Continuous clock corner-peek morph (no opacity-0 flash): after 1 layout frame, morph bg layer scale_x + slide to corner
            if (this._clockPeekIdleId) {
                try { GLib.source_remove(this._clockPeekIdleId); } catch (_e) {}
                this._clockPeekIdleId = 0;
            }
            this._clockPeekIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                this._clockPeekIdleId = 0;
                if (!this._isAlive() || !this._isBarHidden || this._activeCornerPeekMode !== 'clock')
                    return GLib.SOURCE_REMOVE;
                let nextSysW = 0;
                try {
                    const [, prefW] = this._systemIsland.get_preferred_width(-1);
                    if (Number.isFinite(prefW) && prefW > 0)
                        nextSysW = Math.round(prefW);
                } catch (_e) {}
                if (nextSysW <= 0)
                    nextSysW = Math.round(this._systemIsland.width || 0);
                Motion.animateSurfaceWidthMorph(this._systemBgLayer, prevSysW, nextSysW, {
                    pivotX: cornerPivotX,
                });
                const targetTx = this._computeCornerPeekTargetTx();
                Motion.animateMorph(this._systemIsland, {
                    translation_x: targetTx,
                }, {
                    onComplete: () => {
                        if (!this._isAlive() || !this._isBarHidden)
                            return;
                        this._scheduleRegionUpdate();
                        this._onCornerPeekSettled?.();
                    },
                });
                return GLib.SOURCE_REMOVE;
            });
        } else {
            const prevSysW = Math.round(this._systemIsland.width || 0);
            this._activeCornerPeekMode = 'none';
            if (this._visibilityMode !== 'always')
                this._setUnredirectInhibited(true);
            this._panelSpacer.reactive = true;
            this._appsIsland.reactive = true;
            this._rootRow.visible = true;

            if (wasCornerPeek) {
                this._rootRow.translation_y = 0;
                this._rootRow.opacity = 255;
                this._trayExtBox.visible = true;
                this._quickSettingsSlot.visible = true;
                this._syncSystemSeparators();
                if (layoutMode === 'panel')
                    this._applySurfaceStylesOnly();

                if (immediate) {
                    this._trayExtBox.opacity = 255;
                    this._quickSettingsSlot.opacity = 255;
                    this._appsIsland.translation_y = 0;
                    this._appsIsland.opacity = 255;
                    this._systemIsland.translation_x = 0;
                    this._systemIsland.opacity = 255;
                    this._systemBgLayer.scale_x = 1.0;
                    this._chrome.clip_to_allocation = false;
                    this._chrome?.queue_redraw?.();
                    return;
                }

                // Reveal apps island (260ms EASE_OUT_QUINT) & continuously morph system island back to full width (360ms, no flash!)
                Motion.animateShow(this._appsIsland, {
                    translation_y: 0,
                    opacity: 255,
                });

                if (prevCornerMode === 'clock') {
                    this._trayExtBox.opacity = 0;
                    this._quickSettingsSlot.opacity = 0;
                    Motion.animateShow(this._trayExtBox, { opacity: 255 });
                    Motion.animateShow(this._quickSettingsSlot, { opacity: 255 });
                    let nextSysW = 0;
                    try {
                        const [, prefW] = this._systemIsland.get_preferred_width(-1);
                        if (Number.isFinite(prefW) && prefW > 0)
                            nextSysW = Math.round(prefW);
                    } catch (_e) {}
                    Motion.animateSurfaceWidthMorph(this._systemBgLayer, prevSysW, nextSysW, {
                        pivotX: cornerPivotX,
                    });
                } else {
                    this._trayExtBox.opacity = 255;
                    this._quickSettingsSlot.opacity = 255;
                }

                Motion.animateMorph(this._systemIsland, {
                    translation_x: 0,
                    opacity: 255,
                }, {
                    onComplete: () => {
                        if (!this._isAlive())
                            return;
                        if (!this._isBarHidden) {
                            this._chrome.clip_to_allocation = false;
                            this._chrome?.queue_redraw?.();
                        }
                    },
                });
                return;
            }

            this._trayExtBox.visible = true;
            this._trayExtBox.opacity = 255;
            this._quickSettingsSlot.visible = true;
            this._quickSettingsSlot.opacity = 255;
            this._syncSystemSeparators();
            this._applySurfaceStylesOnly();

            this._chrome.clip_to_allocation = false;
            this._appsIsland.translation_y = 0;
            this._appsIsland.opacity = 255;
            this._systemIsland.translation_x = 0;
            this._systemIsland.opacity = 255;
            this._systemBgLayer.scale_x = 1.0;

            if (immediate) {
                this._rootRow.translation_y = 0;
                this._rootRow.opacity = 255;
                this._chrome?.queue_redraw?.();
                return;
            }
            Motion.animateShow(this._rootRow, {
                translation_y: 0,
                opacity: 255,
            }, {
                onComplete: () => {
                    if (!this._isAlive())
                        return;
                    if (!this._isBarHidden)
                        this._chrome?.queue_redraw?.();
                },
            });
        }
    }

    setWindowNear(isNear) {
        const nextNear = Boolean(isNear);
        if (nextNear === this._isWindowNear || !this._isAlive())
            return;
        this._isWindowNear = nextNear;
        this.updateOpacityOnly();
    }

    getRestingBarRect() {
        if (!this._isAlive())
            return null;
        const mon = this._getMonitor();
        if (!mon)
            return null;
        if (!this._cachedRestingRect)
            this._applyVisualStyle();
        const c = this._cachedRestingRect;
        if (!c)
            return null;

        let width;
        let x;
        if (c.layoutMode === 'panel') {
            width = Math.max(1, Math.round(c.monWidth - c.padLeft - (c.padRight || 0)));
            x = Math.round(c.monX + c.padLeft);
        } else {
            let natWidth = 0;
            const isClockShrunk = this._isBarHidden && this._activeCornerPeekMode === 'clock';
            if (isClockShrunk && this._lastFullRowWidth > 0) {
                natWidth = this._lastFullRowWidth;
            } else {
                if (typeof this._rootRow?.get_preferred_width === 'function') {
                    try {
                        const [, prefW] = this._rootRow.get_preferred_width(-1);
                        if (Number.isFinite(prefW) && prefW > 0)
                            natWidth = prefW;
                    } catch (_e) {}
                }
                if (natWidth <= 0 && this._rootRow?.visible) {
                    const [rowW] = this._rootRow?.get_size?.() || [0, 0];
                    if (Number.isFinite(rowW) && rowW > 0)
                        natWidth = rowW;
                }
                if (!this._isBarHidden && this._trayExtBox?.visible && this._quickSettingsSlot?.visible && natWidth > 0)
                    this._lastFullRowWidth = natWidth;
            }
            width = Math.min(c.monWidth, Math.round(natWidth > 0 ? natWidth : c.monWidth));
            x = Math.round(c.monX + Math.round((c.monWidth - width) / 2));
        }

        return {
            x,
            y: Math.round(c.y),
            width,
            height: Math.round(c.height),
            monX: c.monX,
            monY: c.monY,
            monWidth: c.monWidth,
            monHeight: c.monHeight,
            position: c.position,
        };
    }

    updateVisualStyle() {
        this._applyVisualStyle();
        if (this._isBarHidden)
            this.setHiddenState(true, true);
    }

    updateLayout() {
        if (!this._isAlive())
            return;

        const layoutMode = this._settings.get_string('layout-mode');
        const prevMode = this._lastLayoutMode;
        const shouldCrossfade = Boolean(
            prevMode &&
            prevMode !== layoutMode &&
            !this._isBarHidden &&
            this._rootRow.mapped &&
            Motion.isMotionEnabled() &&
            Main.uiGroup
        );
        this._lastLayoutMode = layoutMode;

        // Crossfade between layout modes (Archipelago / Dock / Full Panel) using a GPU Clone snapshot
        this._destroyModeCrossfadeClone();
        if (shouldCrossfade) {
            try {
                const [rx, ry] = this._rootRow.get_transformed_position();
                const [rw, rh] = this._rootRow.get_transformed_size();
                if (rw > 4 && rh > 4) {
                    const clone = new Clutter.Clone({
                        source: this._rootRow,
                        reactive: false,
                        x: Math.round(rx),
                        y: Math.round(ry),
                        width: Math.round(rw),
                        height: Math.round(rh),
                        opacity: this._rootRow.opacity,
                    });
                    Main.uiGroup.add_child(clone);
                    this._modeCrossfadeClone = clone;
                    Motion.animateHide(clone, { opacity: 0 }, {
                        onComplete: () => {
                            if (this._modeCrossfadeClone === clone)
                                this._modeCrossfadeClone = null;
                            try {
                                if (!clone.is_destroyed?.())
                                    clone.destroy();
                            } catch (_e) {}
                        },
                    });
                }
            } catch (_e) {
                this._destroyModeCrossfadeClone();
            }
        }

        const showApps = this._settings.get_boolean('show-apps-button');
        const hasStartChildren = this._startSlot.get_n_children() > 0;
        if (layoutMode === 'panel' || layoutMode === 'dock' || !this._isBarHidden)
            this._systemIsland.translation_x = 0;

        // Keep outer chrome FILL in ALL layout modes so Mutter always assigns struts across monitor width
        this._chrome.x_align = Clutter.ActorAlign.FILL;

        if (layoutMode === 'panel') {
            this._rootRow.x_align = Clutter.ActorAlign.FILL;
            this._rootRow.x_expand = true;
            this._appsIsland.x_expand = false;
            this._systemIsland.x_expand = false;
            this._trayExtBox.x_expand = false;
            this._dateSlot.x_expand = false;
            this._quickSettingsSlot.x_expand = false;
            this._panelSpacer.visible = true;
            this._panelSpacer.x_expand = true;
            this._systemIsland.visible = this._isPrimary;
        } else if (layoutMode === 'dock') {
            this._rootRow.x_align = Clutter.ActorAlign.CENTER;
            this._rootRow.x_expand = false;
            this._panelSpacer.visible = false;
            this._panelSpacer.x_expand = false;
            this._systemIsland.visible = false;
        } else {
            // 'islands': centered dual islands inside full-width outer chrome (apps only on secondary monitors)
            this._rootRow.x_align = Clutter.ActorAlign.CENTER;
            this._rootRow.x_expand = false;
            this._panelSpacer.visible = false;
            this._panelSpacer.x_expand = false;
            this._systemIsland.visible = this._isPrimary;
        }

        if (!this._isPrimary || layoutMode === 'dock' || !hasStartChildren) {
            this._startHiddenWithAnchor = false;
            this._startSlot.visible = false;
            this._startSlot.set_style('');
        } else if (showApps) {
            this._startHiddenWithAnchor = false;
            this._startSlot.visible = true;
            this._startSlot.set_style('');
        } else {
            // Collapse _startSlot to 0px while keeping it mapped so sadeem-menu opens from the bar on Super key
            this._startHiddenWithAnchor = true;
            this._startSlot.visible = true;
            this._startSlot.set_style('width: 0px; min-width: 0px; padding: 0px; margin: 0px;');
        }

        this._applyVisualStyle();
        if (this._isBarHidden) {
            this.setHiddenState(true, true);
        } else if (shouldCrossfade) {
            const position = computeEffectivePosition(layoutMode, this._settings.get_string('position'));
            this._rootRow.set_pivot_point?.(0.5, position === 'top' ? 0.0 : 1.0);
            this._rootRow.remove_all_transitions?.();
            this._rootRow.opacity = 0;
            this._rootRow.scale_y = 0.96;
            Motion.animateShow(this._rootRow, {
                opacity: 255,
                scale_y: 1.0,
            });
        }
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;

        this._destroyModeCrossfadeClone();
        this._setUnredirectInhibited(false);

        if (this._regionsIdleId) {
            try {
                GLib.source_remove(this._regionsIdleId);
            } catch (_e) {}
            this._regionsIdleId = 0;
        }
        if (this._clockPeekIdleId) {
            try {
                GLib.source_remove(this._clockPeekIdleId);
            } catch (_e) {}
            this._clockPeekIdleId = 0;
        }

        this._disconnectAllSignals();

        if (this._chrome) {
            if (this._chromeDestroyId && !this._chrome.is_destroyed?.()) {
                try {
                    this._chrome.disconnect(this._chromeDestroyId);
                } catch (_e) {}
            }
            this._chromeDestroyId = 0;
            try {
                Main.layoutManager?.removeChrome(this._chrome);
            } catch (_e) {}
            try {
                if (!this._chrome.is_destroyed?.())
                    this._chrome.destroy();
            } catch (_e) {}
            this._chrome = null;
        }
        this._ifaceSettings = null;
    }
}
