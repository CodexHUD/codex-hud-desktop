#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>

typedef void (*CodexHudSnapshotCallback)(
    const uint8_t *bytes,
    size_t len,
    uint32_t width,
    uint32_t height,
    void *ctx
);

void codexhud_capture_wkwebview_rect(
    void *wkwebview_ptr,
    double x,
    double y,
    double width,
    double height,
    CodexHudSnapshotCallback cb,
    void *ctx
) {
    if (!wkwebview_ptr || !cb || width <= 0 || height <= 0) {
        if (cb) {
            cb(NULL, 0, 0, 0, ctx);
        }
        return;
    }

    WKWebView *webView = (__bridge WKWebView *)wkwebview_ptr;
    CGRect bounds = webView.bounds;
    double clampedX = fmax(0.0, fmin(x, bounds.size.width));
    double clampedY = fmax(0.0, fmin(y, bounds.size.height));
    double clampedW = fmin(width, bounds.size.width - clampedX);
    double clampedH = fmin(height, bounds.size.height - clampedY);
    if (clampedW <= 1.0 || clampedH <= 1.0) {
        cb(NULL, 0, 0, 0, ctx);
        return;
    }

    WKSnapshotConfiguration *config = [[WKSnapshotConfiguration alloc] init];
    config.rect = CGRectMake(clampedX, clampedY, clampedW, clampedH);
    if (@available(macOS 10.15, *)) {
        config.afterScreenUpdates = YES;
    }

    [webView takeSnapshotWithConfiguration:config
                         completionHandler:^(NSImage * _Nullable image, NSError * _Nullable error) {
        if (error || !image) {
            cb(NULL, 0, 0, 0, ctx);
            return;
        }
        CGImageRef cgImage = [image CGImageForProposedRect:NULL context:nil hints:nil];
        if (!cgImage) {
            cb(NULL, 0, 0, 0, ctx);
            return;
        }
        uint32_t pxW = (uint32_t)CGImageGetWidth(cgImage);
        uint32_t pxH = (uint32_t)CGImageGetHeight(cgImage);
        NSBitmapImageRep *rep = [[NSBitmapImageRep alloc] initWithCGImage:cgImage];
        NSData *png = [rep representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
        if (!png || png.length == 0) {
            cb(NULL, 0, 0, 0, ctx);
            return;
        }
        cb((const uint8_t *)png.bytes, (size_t)png.length, pxW, pxH, ctx);
    }];
}
