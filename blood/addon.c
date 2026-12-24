// Node-API owns the JS handles. The linked Blood archive owns every operation.
// This file only lends two byte arrays for one synchronous call.
#define NAPI_VERSION 8
#include <node_api.h>
#include <stdint.h>
#ifdef __linux__
#include <gnu/libc-version.h>
#endif
#include "tsdraft-addon.h"

typedef uint32_t (*operation)(const uint8_t *, size_t, uint8_t *, size_t);
typedef struct {
    const char *name;
    operation run;
} Entry;

#define ENTRY(name) {#name, name},
static Entry entries[] = {
#include "addon-entries.inc"
};
#undef ENTRY

typedef struct {
    uint8_t *ptr;
    size_t size;
} Bytes;

static bool view(napi_env env, napi_value value, Bytes *out) {
    napi_typedarray_type type;
    napi_value backing;
    bool ordinary, detached;
    void *data;
    size_t size;
    // Shared buffers can change from another thread while Blood reads.
    if (napi_get_typedarray_info(env, value, &type, &size, &data, &backing, NULL) != napi_ok ||
        type != napi_uint8_array ||
        napi_is_arraybuffer(env, backing, &ordinary) != napi_ok || !ordinary ||
        napi_is_detached_arraybuffer(env, backing, &detached) != napi_ok || detached ||
        (size && !data)) return false;
    *out = (Bytes){data, size};
    return true;
}

static bool overlaps(Bytes a, Bytes b) {
    if (!a.size || !b.size) return false;
    const uintptr_t first = (uintptr_t)a.ptr, second = (uintptr_t)b.ptr;
    return first <= second ? second - first < a.size : first - second < b.size;
}

static napi_value invoke(napi_env env, napi_callback_info info) {
    size_t argc = 2;
    napi_value args[2], result;
    void *context;
    Bytes input, output;
    if (napi_get_cb_info(env, info, &argc, args, NULL, &context) != napi_ok || argc != 2 ||
        !view(env, args[0], &input) || !view(env, args[1], &output) || overlaps(input, output)) {
        napi_throw_type_error(env, NULL, "Expected disjoint Uint8Arrays backed by ArrayBuffers");
        return NULL;
    }
    const Entry *entry = context;
    // Do not call JS or retain either pointer past this call.
    const uint32_t written = entry->run(input.ptr, input.size, output.ptr, output.size);
    if (napi_create_uint32(env, written, &result) != napi_ok) {
        napi_throw_error(env, NULL, "Unable to return Blood result size");
        return NULL;
    }
    return result;
}

NAPI_MODULE_INIT() {
#ifdef __linux__
    // Only glibc has this. On arm64, musl would otherwise load an addon built for glibc.
    if (!*gnu_get_libc_version()) return NULL;
#endif
    for (size_t i = 0; i < sizeof(entries) / sizeof(entries[0]); ++i) {
        Entry *entry = &entries[i];
        napi_value fn;
        if (napi_create_function(env, entry->name, NAPI_AUTO_LENGTH, invoke, entry, &fn) != napi_ok ||
            napi_set_named_property(env, exports, entry->name, fn) != napi_ok) {
            napi_throw_error(env, NULL, "Unable to register Blood operations");
            return NULL;
        }
    }
    return exports;
}
