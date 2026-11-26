import sys
import gi

gi.require_version("Gtk", "3.0")
from gi.repository import Gtk, Gdk, GLib

mode = sys.argv[1]
uris = [GLib.filename_to_uri(p, None) for p in sys.argv[2:]]
gnome = (mode + "\n" + "\n".join(uris)).encode()
plain = ("\r\n".join(uris) + "\r\n").encode()

GNOME = Gdk.Atom.intern("x-special/gnome-copied-files", False)
URIS = Gdk.Atom.intern("text/uri-list", False)

win = Gtk.Invisible()
Gtk.selection_add_target(win, Gdk.SELECTION_CLIPBOARD, GNOME, 1)
Gtk.selection_add_target(win, Gdk.SELECTION_CLIPBOARD, URIS, 2)


def give(_widget, data, info, _time):
    data.set(data.get_target(), 8, gnome if info == 1 else plain)


def lost(_widget, _event):
    Gtk.main_quit()
    return True


win.connect("selection-get", give)
win.connect("selection-clear-event", lost)
if not Gtk.selection_owner_set(win, Gdk.SELECTION_CLIPBOARD, Gdk.CURRENT_TIME):
    print("could not own the clipboard", flush=True)
    sys.exit(1)
print("ready", flush=True)
GLib.timeout_add_seconds(60, Gtk.main_quit)
Gtk.main()
