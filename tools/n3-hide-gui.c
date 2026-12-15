#define _GNU_SOURCE
#include <dlfcn.h>
#include <fcntl.h>
#include <stdint.h>
#include <stdio.h>
#include <unistd.h>
typedef struct __attribute__((packed)) {
    uint8_t enable, global_alpha, pre_blend, pad0;
    uint32_t alpha; uint8_t alg, order, pad1[2]; uint32_t pos; int32_t x, y;
} blend_t;
typedef int (*push_fn)(void *, int, void *);
typedef int (*blend_fn)(void *, int8_t, void *);
static push_fn g_real; static blend_fn g_blend; static int g_done;
static void logf(const char *fmt, int a, int b) {
    char buf[160]; int n = snprintf(buf, sizeof buf, fmt, a, b);
    int fd = open("/data/dji/hide_gui.log", O_WRONLY | O_CREAT | O_APPEND, 0666);
    if (fd >= 0) { write(fd, buf, n); close(fd); }
}
__attribute__((constructor)) static void init(void) { logf("loaded pid=%d uid=%d\n", (int)getpid(), (int)getuid()); }
__attribute__((visibility("default")))
int duss_hal_display_push_frame(void *handle, int plane, void *frame) {
    if (!g_real) {
        g_real = (push_fn)dlsym(RTLD_NEXT, "duss_hal_display_push_frame");
        g_blend = (blend_fn)dlsym(RTLD_DEFAULT, "duss_hal_display_plane_blending_set");
        if (!g_blend) { void *h = dlopen("libduml_hal.so", RTLD_NOW | RTLD_GLOBAL); if (h) g_blend = (blend_fn)dlsym(h, "duss_hal_display_plane_blending_set"); }
        logf("init real=%d blend=%d\n", (int)(long)g_real, (int)(long)g_blend);
    }
    int rc = g_real ? g_real(handle, plane, frame) : 0;
    if (g_blend && !g_done && plane >= 0 && plane < 8 && plane != 4) {
        blend_t b = { .enable = 1, .global_alpha = 1, .alpha = 0, .order = (uint8_t)(plane == 6 ? 1 : 2) };
        int r = g_blend(handle, (int8_t)plane, &b);
        logf("hide plane %d rc=%d\n", plane, r);
        if (r == 0) g_done = 1;
    }
    return rc;
}
