Name:           sadeem-bar
Version:        %{?pkg_version}%{!?pkg_version:1.2.6}
Release:        1
Summary:        Sadeem Bar — Native GNOME Shell Archipelago / Panel / Dock Extension
License:        GPL-3.0-or-later
URL:            https://github.com/saifdiv432/sadeem-bar
Source0:        %{name}-%{version}.tar.gz
BuildArch:      noarch

Requires:       gnome-shell
Requires:       glib2

%description
Sadeem Bar (sadeem-bar@sadeem.os) is the native GNOME Shell taskbar and dock
extension for Sadeem OS / Fedora Silverblue, featuring Archipelago islands,
panel and dock layouts, intellihide with unredirect safety, live window
previews, and multi-monitor isolation.

%prep
%setup -q

%build
# Pure GJS ESM extension + GSettings schema.

%install
EXTDIR="%{buildroot}%{_datadir}/gnome-shell/extensions/sadeem-bar@sadeem.os"
install -d -m 0755 "${EXTDIR}/schemas"
for f in \
  appIcons.js \
  barContainer.js \
  barUtils.js \
  extension.js \
  i18n.js \
  intellihide.js \
  metadata.json \
  motion.js \
  panelManager.js \
  stylesheet.css \
  windowPreviews.js
do
  install -m 0644 "usr/share/gnome-shell/extensions/sadeem-bar@sadeem.os/${f}" "${EXTDIR}/${f}"
done
install -m 0644 usr/share/gnome-shell/extensions/sadeem-bar@sadeem.os/schemas/org.sadeem.bar.gschema.xml "${EXTDIR}/schemas/org.sadeem.bar.gschema.xml"
glib-compile-schemas --strict "${EXTDIR}/schemas"

install -D -m 0644 usr/share/glib-2.0/schemas/org.sadeem.bar.gschema.xml \
  %{buildroot}%{_datadir}/glib-2.0/schemas/org.sadeem.bar.gschema.xml

%files
%license LICENSE
%doc README.md
%{_datadir}/gnome-shell/extensions/sadeem-bar@sadeem.os/
%{_datadir}/glib-2.0/schemas/org.sadeem.bar.gschema.xml

%changelog
* Fri Dec 04 2026 Sadeem OS <saifdiv432@users.noreply.github.com> - 1.1.1-1
- Keep Archipelago/Dock bar visible while pointer rests on trigger edge beside islands (!this._currentHidden && atTriggerEdge), refreshing hover state in poll to prevent autohide edge oscillation

* Fri Dec 04 2026 Sadeem OS <saifdiv432@users.noreply.github.com> - 1.1.0-1
- Add live Window Aero Peek on 180ms preview card hover (Clutter.Clone above normal windows and below popup & Sadeem Bar, non-activating) with clean leave/close/unmanaged teardown
- Add hide-corner-mode GSettings key ('none', 'clock', 'system-island') for autohide/dodge corner peek in RTL/LTR with fullscreen respect and zero affectsStruts or _barHovered churn

* Wed Dec 02 2026 Sadeem OS <saifdiv432@users.noreply.github.com> - 1.0.5-1
- Trigger intellihide reveal before positioning open panel menus and re-anchor after slide-in
- Prevent GLib.idle_add leak after AppIconsBar destroy by clearing context menus first and guarding destroyed state
- Use stable window sequence for 3+ window cycling, restrict bar scroll workspace switching to switch-workspace, and check mapped in syncIconGeometries
- Guard WindowPreviewPopup against destroyed active button hover and listen to unmanaged signals to drop closed window clones
- Fix GNOME 48-49 isWindowMaximized flag mask, bound reveal band X check to barRect, eliminate monitors-changed index race, disconnect BarContainer signals on chrome destroy, and fix spec changelog headers

* Tue Dec 01 2026 Sadeem OS <saifdiv432@users.noreply.github.com> - 1.0.4-1
- Remove redundant JS hover class toggling on system/start pills to eliminate double CSS restyles
- Avoid redundant boxPointer relayouts and synchronous intellihide evaluation on menu open while bar is visible
- Zero panelBox opacity and clear transitions in hidePanelImmediate to prevent boot startup animation flash

* Mon Nov 30 2026 Sadeem OS <saifdiv432@users.noreply.github.com> - 1.0.3-1
- Fix intellihide oscillation loop by avoiding reactive/track_hover thrashing on edge trigger and guarding trigger/bar hover with pointer-edge coordinates

* Mon Nov 30 2026 Sadeem OS <saifdiv432@users.noreply.github.com> - 1.0.2-1
- Fix ReferenceError in IntellihideController constructor by destructuring deferInitialEval

* Mon Nov 30 2026 Sadeem OS <saifdiv432@users.noreply.github.com> - 1.0.1-1
- Make full .sadeem-bar-sys-pill hover capsule clickable via .sadeem-bar-sys-btn FILL layout and padding
- Disable intellihide edge trigger reactivity/visibility cleanly when bar is visible
- Initialize BarContainer affectsStruts=false for non-'always' visibility modes and hide synchronously before first frame
- Immediately hide Main.overview.dash and Main.layoutManager.panelBox synchronously at enable() start
- Replace deprecated St.ButtonMask.ONE with St.ButtonMask.PRIMARY and single-value St CSS box-shadow

* Sun Nov 29 2026 Sadeem OS <saifdiv432@users.noreply.github.com> - 1.0.0-1
- Initial standalone RPM release (v1.0.0) split from Sadeem OS
