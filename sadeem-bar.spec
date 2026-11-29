Name:           sadeem-bar
Version:        %{?pkg_version}%{!?pkg_version:1.0.0}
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
  intellihide.js \
  metadata.json \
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
* Sun Nov 29 2026 Sadeem OS <saifdiv432@users.noreply.github.com> - 1.0.0-1
- Initial standalone RPM release (v1.0.0) split from Sadeem OS
