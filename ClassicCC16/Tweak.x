// ClassicCC16 - Native Logos tweak for iOS 27.0 - 27.2.x (SpringBoard)
// Removes Liquid Glass shaders from CABackdropLayer inside Control Center,
// recolors vector CCUICAPackageView glyphs (sun / AirPods) to iOS 16 monochrome,
// and applies continuous rounded-square corners without clipping long-press menus.

#import <UIKit/UIKit.h>
#import <QuartzCore/QuartzCore.h>

@interface CAFilter : NSObject
@property (copy, readonly) NSString *name;
@property (copy, readonly) NSString *type;
@end

static const CGFloat kCC16TileRadius = 18.0;
static const CGFloat kCC16SliderRadius = 22.0;

static BOOL cc16_isControlCenterLayer(CALayer *layer) {
    CALayer *cur = layer;
    for (int i = 0; i < 10 && cur; i++) {
        id delegate = cur.delegate;
        if (delegate) {
            NSString *clsName = NSStringFromClass([delegate class]);
            if ([clsName containsString:@"CCUI"] || [clsName containsString:@"ControlCenter"]) {
                return YES;
            }
        }
        cur = cur.superlayer;
    }
    return NO;
}

static BOOL cc16_isInsideSlider(UIView *view) {
    UIView *cur = view.superview;
    for (int i = 0; i < 6 && cur; i++) {
        if ([NSStringFromClass([cur class]) containsString:@"Slider"]) {
            return YES;
        }
        cur = cur.superview;
    }
    return NO;
}

static void cc16_recolorShapeLayers(CALayer *layer, CGColorRef monoColor, int depth) {
    if (!layer || depth > 8) return;
    if ([layer isKindOfClass:[CAShapeLayer class]]) {
        CAShapeLayer *shape = (CAShapeLayer *)layer;
        if (shape.fillColor) shape.fillColor = monoColor;
        if (shape.strokeColor) shape.strokeColor = monoColor;
    }
    for (CALayer *sub in layer.sublayers) {
        cc16_recolorShapeLayers(sub, monoColor, depth + 1);
    }
}

static void cc16_applyRoundedSquare(UIView *view, CGFloat radius, BOOL clipWhenCompact) {
    if (!view) return;
    CGSize sz = view.bounds.size;
    if (sz.width < 24.0 || sz.height < 24.0) return;

    CGFloat clamped = MIN(radius, MIN(sz.width, sz.height) * 0.36);
    view.layer.cornerRadius = clamped;
    view.layer.cornerCurve = kCACornerCurveContinuous;
    view.layer.borderWidth = 0.0;
    view.layer.shadowOpacity = 0.0;

    // Avoid clipping expanded modules or long-press context menus
    BOOL isExpanded = (sz.width > 250.0 && sz.height > 210.0);
    if (isExpanded) {
        view.clipsToBounds = NO;
    } else if (clipWhenCompact) {
        view.clipsToBounds = YES;
    }
}

// 1. Strip Liquid Glass filters from CABackdropLayer inside Control Center
%hook CABackdropLayer

- (void)setFilters:(NSArray *)filters {
    if (!filters || !cc16_isControlCenterLayer(self)) {
        %orig;
        return;
    }

    NSMutableArray *clean = [NSMutableArray arrayWithCapacity:filters.count];
    for (id f in filters) {
        NSString *name = ([f respondsToSelector:@selector(name)] ? [(CAFilter *)f name] : @"") ?: @"";
        NSString *type = ([f respondsToSelector:@selector(type)] ? [(CAFilter *)f type] : @"") ?: @"";
        NSString *combined = [[name stringByAppendingString:type] lowercaseString];

        if ([combined containsString:@"glass"] ||
            [combined containsString:@"specular"] ||
            [combined containsString:@"refract"] ||
            [combined containsString:@"displace"] ||
            [combined containsString:@"luma"]) {
            continue;
        }
        [clean addObject:f];
    }
    %orig(clean);
}

%end

// 2. Recolor vector slider glyphs (brightness sun & volume AirPods) to monochrome
%hook CCUICAPackageView

- (void)layoutSubviews {
    %orig;
    if (!cc16_isInsideSlider(self)) return;
    UIColor *mono = [UIColor colorWithWhite:0.22 alpha:0.92];
    cc16_recolorShapeLayers(self.layer, mono.CGColor, 0);
}

%end

// 3. Classic iOS 16 rounded-square module tiles & buttons
%hook CCUIContentModuleContentContainerView

- (void)layoutSubviews {
    %orig;
    cc16_applyRoundedSquare(self, kCC16TileRadius, NO);
    self.backgroundColor = [UIColor colorWithWhite:0.08 alpha:0.72];
}

%end

%hook CCUIRoundButton

- (void)layoutSubviews {
    %orig;
    cc16_applyRoundedSquare(self, kCC16TileRadius, YES);
}

%end

%hook CCUIButtonModuleView

- (void)layoutSubviews {
    %orig;
    cc16_applyRoundedSquare(self, kCC16TileRadius, YES);
}

%end

%hook CCUIContinuousSliderView

- (void)layoutSubviews {
    %orig;
    cc16_applyRoundedSquare(self, kCC16SliderRadius, YES);
    if (self.superview) {
        cc16_applyRoundedSquare(self.superview, kCC16SliderRadius, YES);
    }
}

%end

%ctor {
    %init;
}
