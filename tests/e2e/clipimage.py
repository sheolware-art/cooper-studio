import sys
import gi

gi.require_version("Gtk", "3.0")
gi.require_version("GdkPixbuf", "2.0")
from gi.repository import Gtk, Gdk, GdkPixbuf, GLib

picture = GdkPixbuf.Pixbuf.new_from_file(sys.argv[1])
board = Gtk.Clipboard.get(Gdk.SELECTION_CLIPBOARD)
board.set_image(picture)
print("ready", flush=True)
GLib.timeout_add_seconds(60, Gtk.main_quit)
Gtk.main()
