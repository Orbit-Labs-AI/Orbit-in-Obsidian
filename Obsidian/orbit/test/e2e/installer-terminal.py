import os
import sys


def windows_terminal(command, answer):
    import ctypes
    import msvcrt
    import struct
    import subprocess

    kernel = ctypes.WinDLL("kernel32", use_last_error=True)

    def check(ok):
        if not ok:
            raise ctypes.WinError(ctypes.get_last_error())

    # Never queue input in a console inherited from the person running the test.
    kernel.FreeConsole()
    check(kernel.AllocConsole())
    keys = os.open("CONIN$", os.O_RDWR)
    screen = os.open("CONOUT$", os.O_RDWR)
    stdin = ctypes.c_void_p(msvcrt.get_osfhandle(keys))
    stdout = ctypes.c_void_p(msvcrt.get_osfhandle(screen))
    count = ctypes.c_ulong()
    chars = ("\x1a" if answer == "eof" else answer) + "\r"
    events = bytearray()
    for char in chars:
        vk, modifiers = (ord("Z"), 8) if char == "\x1a" else (ord(char.upper()), 0)
        # INPUT_RECORD: KEY_EVENT followed by a key-down KEY_EVENT_RECORD.
        events.extend(struct.pack("<H2xIHHHHI", 1, 1, 1, vk, 0, ord(char), modifiers))
    check(kernel.WriteConsoleInputW(stdin, bytes(events), len(chars), ctypes.byref(count)))
    if count.value != len(chars):
        raise RuntimeError("incomplete console input")
    child = subprocess.run(command, stdin=keys, stdout=screen, stderr=screen, timeout=15)
    output = ctypes.create_unicode_buffer(16384)
    check(kernel.ReadConsoleOutputCharacterW(stdout, output, len(output), 0, ctypes.byref(count)))
    sys.stdout.buffer.write(output[:count.value].rstrip().encode("utf-8"))
    return child.returncode


def unix_terminal(command, answer):
    import errno
    import pty

    pid, fd = pty.fork()
    if not pid:
        os.execvp(command[0], command)
    output = bytearray()
    sent = False
    while True:
        try:
            chunk = os.read(fd, 4096)
        except OSError as error:
            if error.errno != errno.EIO:
                raise
            break
        if not chunk:
            break
        output.extend(chunk)
        if not sent and b"Install anyway? [y/N]" in output:
            os.write(fd, b"\x04" if answer == "eof" else (answer + "\n").encode())
            sent = True
    os.close(fd)
    sys.stdout.buffer.write(output)
    return os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1])


terminal = windows_terminal if os.name == "nt" else unix_terminal
sys.exit(terminal(sys.argv[2:], sys.argv[1]))
