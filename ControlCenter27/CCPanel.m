#import "CCPanel.h"
#import "../Prefs.h"
@import AVKit;
@import AVFoundation;
@import MediaPlayer;

static __weak id<JCCProvider> source;
void JCCSetProvider(id<JCCProvider> provider) {
    NSCAssert(NSThread.isMainThread, @"Install on main");
    source = provider;
}
static id setting(NSString *key) {
    return prefs_get(@"ControlCenter27", key) ?: (@{@"style": @"iOS 15", @"enabled": @YES, @"blur": @YES, @"haptics": @YES})[key];
}
static BOOL option(NSString *key) { return [setting(key) boolValue]; }
static void pulse(void) {
    if (option(@"haptics")) [[[UIImpactFeedbackGenerator alloc] initWithStyle:UIImpactFeedbackStyleLight] impactOccurred];
}
static UIColor *shade(CGFloat a) { return [UIColor colorWithWhite:0 alpha:a]; }
static void rounded(UIView *v, CGFloat r) {
    v.clipsToBounds = YES;
    v.layer.cornerCurve = kCACornerCurveContinuous;
    v.layer.cornerRadius = r;
}
static UILabel *caption(NSString *text, CGFloat size) {
    UILabel *l = [UILabel new];
    l.text = text; l.textAlignment = NSTextAlignmentCenter;
    l.font = [UIFont systemFontOfSize:size weight:UIFontWeightMedium];
    l.textColor = UIColor.whiteColor;
    l.adjustsFontSizeToFitWidth = YES; l.minimumScaleFactor = .65;
    return l;
}
@interface JCCCard : UIButton
@property(copy) NSString *key;
@property BOOL radio;
@end
@implementation JCCCard
- (void)setHighlighted:(BOOL)value {
    [super setHighlighted:value];
    self.alpha = value ? .62 : 1;
}
- (void)update:(NSNumber *)value {
    BOOL active = value.boolValue;
    self.accessibilityValue = value ? (active ? @"Вкл." : @"Выкл.") : nil;
    self.backgroundColor = self.radio ? (active ? UIColor.systemBlueColor : [UIColor colorWithWhite:1 alpha:.14]) : (active ? [UIColor colorWithWhite:1 alpha:.87] : shade(.64));
    self.tintColor = active && !self.radio ? ([self.key isEqual:@"rotation"] ? UIColor.systemRedColor : UIColor.systemBlueColor) : UIColor.whiteColor;
    [self setTitleColor:self.tintColor forState:UIControlStateNormal];
}
@end

@interface JCCLevel : UIControl
@property BOOL audio;
@property(strong) UIView *fill;
@property(strong) UIImageView *glyph;
@property float level;
@end
@implementation JCCLevel
- (instancetype)initWithAudio:(BOOL)audio {
    if ((self = [super initWithFrame:CGRectZero])) {
        _audio = audio; self.backgroundColor = shade(.63);
        _fill = [UIView new]; _fill.backgroundColor = audio ? UIColor.systemBlueColor : [UIColor colorWithWhite:1 alpha:.9];
        _glyph = [UIImageView new]; _glyph.contentMode = UIViewContentModeScaleAspectFit;
        [self addSubview:_fill]; [self addSubview:_glyph];
        self.isAccessibilityElement = YES; self.accessibilityTraits = UIAccessibilityTraitAdjustable;
        self.accessibilityLabel = audio ? @"Громкость" : @"Яркость";
    }
    return self;
}
- (void)setLevel:(float)v {
    _level = fmaxf(0,fminf(1,v));
    self.accessibilityValue = [NSString stringWithFormat:@"%.0f%%",100*_level];
    _glyph.image = [UIImage systemImageNamed:_audio ? (_level < .001 ? @"speaker.slash.fill" : @"speaker.wave.2.fill") : @"sun.max.fill"];
    _glyph.tintColor = !_audio && _level > .2 ? shade(.65) : [UIColor colorWithWhite:1 alpha:.55];
    [self setNeedsLayout];
}
- (void)layoutSubviews {
    [super layoutSubviews]; CGFloat w=self.bounds.size.width,h=self.bounds.size.height;
    _fill.frame = CGRectMake(0,h*(1-_level),w,h*_level);
    _glyph.frame = CGRectMake(.31*w,h-.69*w,.38*w,.38*w);
}
- (void)change:(float)v { self.level=v; [self sendActionsForControlEvents:UIControlEventValueChanged]; }
- (void)accessibilityIncrement { [self change:_level+.06]; }
- (void)accessibilityDecrement { [self change:_level-.06]; }
- (BOOL)beginTrackingWithTouch:(UITouch *)touch withEvent:(UIEvent *)event { pulse(); return YES; }
- (BOOL)continueTrackingWithTouch:(UITouch *)touch withEvent:(UIEvent *)event {
    CGFloat dy=[touch previousLocationInView:self].y-[touch locationInView:self].y;
    [self change:_level+dy/MAX(1,self.bounds.size.height)]; return YES;
}
@end

@interface JCCMedia : UIView
@property(strong) UILabel *track,*artist;
@property(strong) UIImageView *cover;
@property(strong) UIStackView *transport;
@property(strong) AVRoutePickerView *route;
@end
@implementation JCCMedia
- (instancetype)initWithFrame:(CGRect)frame {
    if ((self=[super initWithFrame:frame])) {
        self.backgroundColor=shade(.69);
        _track=caption(nil,19); _artist=caption(nil,19);
        _artist.textColor=[UIColor colorWithWhite:1 alpha:.55];
        _artist.font=[UIFont systemFontOfSize:19];
        _cover=[UIImageView new]; _cover.contentMode=UIViewContentModeScaleAspectFill; rounded(_cover,6);
        _transport=[UIStackView new]; _transport.distribution=UIStackViewDistributionFillEqually;
        _route=[AVRoutePickerView new]; _route.tintColor=UIColor.lightGrayColor;
        for (UIView *v in @[_cover,_track,_artist,_transport,_route]) [self addSubview:v];
    } return self;
}
- (void)layoutSubviews {
    [super layoutSubviews]; CGFloat s=self.bounds.size.width;
    _cover.frame=CGRectMake(10,8,s*.19,s*.19);
    _route.frame=CGRectMake(s-38,0,38,38);
    CGFloat y=_cover.image ? .27 : .19;
    _track.frame=CGRectMake(8,s*y,s-16,.17*s);
    _artist.frame=CGRectMake(8,s*(y+.17),s-16,.16*s);
    _transport.frame=CGRectMake(4,s*.59,s-8,s*.29);
}
- (void)display:(NSDictionary *)info {
    _track.text=[info[@"title"] isKindOfClass:NSString.class] ? info[@"title"] : @"Нет данных";
    _artist.text=[info[@"artist"] isKindOfClass:NSString.class] ? info[@"artist"] : nil;
    _cover.image=[info[@"artwork"] isKindOfClass:UIImage.class] ? info[@"artwork"] : nil;
    UIButton *play=(UIButton *)_transport.arrangedSubviews[1];
    BOOL playing=[info[@"playing"] isKindOfClass:NSNumber.class] && [info[@"playing"] boolValue];
    [play setImage:[UIImage systemImageNamed:playing ? @"pause.fill" : @"play.fill"] forState:UIControlStateNormal];
    play.accessibilityLabel=playing ? @"Пауза" : @"Воспроизвести";
    [self setNeedsLayout];
}
@end

@interface JCCGrid : UIScrollView
@property(strong) NSMutableArray<UIView *> *tiles;
@property(strong) UIView *network;
@end
@implementation JCCGrid
- (BOOL)touchesShouldCancelInContentView:(UIView *)view { return ![view isKindOfClass:JCCLevel.class]; }
- (void)layoutSubviews {
    [super layoutSubviews];
    CGFloat w=self.bounds.size.width,h=self.bounds.size.height;
    CGFloat scale=MIN([prefs_get(@"ControlCenter27",@"style") isEqual:@"Compact"] ? .62 : .8, w/554.0);
    CGFloat x=(w-468*scale)/2,y=MAX(12,(h-834*scale)*.46);
    // Network, media, lock, mirror, focus, brightness, volume, then 4/4/3.
    const CGRect slots[]={{ {0,0},{2,2} },{{2,0},{2,2}},{{0,2},{1,1}},{{1,2},{1,1}},{{0,3},{2,1}},{{2,2},{1,2}},{{3,2},{1,2}}};
    NSInteger i=0;
    for (UIView *v in _tiles) {
        CGRect r=i<7 ? slots[i] : CGRectMake((i-7)%4,4+(i-7)/4,1,1);
        v.frame=CGRectMake(x+r.origin.x*122*scale,y+r.origin.y*122*scale,(r.size.width*122-20)*scale,(r.size.height*122-20)*scale);
        rounded(v,31*scale); i++;
    }
    i=0;
    for (UIView *v in _network.subviews) {
        v.frame=CGRectMake((22+100*(i%2))*scale,(22+100*(i/2))*scale,80*scale,80*scale);
        rounded(v,40*scale); i++;
    }
    CGSize size=CGSizeMake(w,y+834*scale+16);
    if (!CGSizeEqualToSize(self.contentSize,size)) self.contentSize=size;
}
@end


@interface JCCPopup : UIControl
@property(strong) UIView *box;
@property(strong) UILabel *message;
@property(strong) UIView *detail;
@end
@implementation JCCPopup
- (instancetype)initWithFrame:(CGRect)frame {
    if ((self=[super initWithFrame:frame])) {
        self.backgroundColor=shade(.51); self.accessibilityViewIsModal=YES;
        _box=[UIView new]; rounded(_box,28); _box.backgroundColor=UIColor.secondarySystemBackgroundColor;
        [self addSubview:_box]; _message=caption(nil,18); _message.numberOfLines=3;
        [_box addSubview:_message];
        [self addTarget:self action:@selector(removeFromSuperview) forControlEvents:UIControlEventTouchUpInside];
    } return self;
}
- (void)layoutSubviews {
    [super layoutSubviews]; CGRect b=UIEdgeInsetsInsetRect(self.bounds,self.safeAreaInsets);
    CGFloat w=MIN(320,b.size.width-24),h=MIN(b.size.height-12,_detail ? 215 : 124);
    _box.bounds=CGRectMake(0,0,MAX(1,w),MAX(1,h)); _box.center=CGPointMake(CGRectGetMidX(b),CGRectGetMidY(b));
    _message.frame=CGRectMake(10,0,w-20,_detail ? 65 : h);
    _detail.frame=CGRectMake(18,65,w-36,MAX(0,h-80));
}
@end

@interface JCCPanel : UIView <UIGestureRecognizerDelegate>
@property(strong) JCCGrid *grid;
@property(strong) JCCLevel *light,*volume;
@property(strong) JCCMedia *media;
@property(strong) NSMutableArray<JCCCard *> *cards;
@property(strong) NSTimer *timer;
@property(weak) JCCPopup *popup;
@end
@implementation JCCPanel
- (JCCCard *)card:(NSArray<NSString *> *)spec radio:(BOOL)radio {
    JCCCard *b=[JCCCard new]; b.key=spec[0]; b.accessibilityLabel=spec[1]; b.radio=radio;
    UIImage *icon=spec.count>2 ? [UIImage systemImageNamed:spec[2]] : nil;
    if ([b.key isEqual:@"bluetooth"] || [b.key isEqual:@"calculator"]) {
        UIGraphicsImageRenderer *renderer=[[UIGraphicsImageRenderer alloc] initWithSize:CGSizeMake(28,32)];
        icon=[[renderer imageWithActions:^(UIGraphicsImageRendererContext *ctx) {
            [UIColor.whiteColor set];
            if (radio) {
                CGPoint points[]={{6,9},{20,22},{13,28},{13,4},{20,10},{6,23}};
                UIBezierPath *path=[UIBezierPath bezierPath]; path.lineWidth=2;
                [path moveToPoint:points[0]];
                for (int i=1;i<6;i++) [path addLineToPoint:points[i]];
                [path stroke];
            } else {
                [[UIBezierPath bezierPathWithRoundedRect:CGRectMake(3,1,22,30) cornerRadius:4] fill];
                CGContextSetBlendMode(ctx.CGContext,kCGBlendModeClear);
                [[UIBezierPath bezierPathWithRoundedRect:CGRectMake(6,4,16,6) cornerRadius:1] fill];
                for (int i=0;i<9;i++) [[UIBezierPath bezierPathWithOvalInRect:CGRectMake(6+6*(i%3),13+6*(i/3),4,4)] fill];
            }
        }] imageWithRenderingMode:UIImageRenderingModeAlwaysTemplate];
    }
    if (icon) {
        [b setImage:icon forState:UIControlStateNormal];
        [b setPreferredSymbolConfiguration:[UIImageSymbolConfiguration configurationWithPointSize:radio ? 21 : 26 weight:UIImageSymbolWeightMedium] forImageInState:UIControlStateNormal];
    } else {
        [b setTitle:radio ? @"ᛒ" : spec[1] forState:UIControlStateNormal];
        b.titleLabel.font=[UIFont systemFontOfSize:radio ? 29 : 13]; b.titleLabel.adjustsFontSizeToFitWidth=YES;
    }
    if ([b.key isEqual:@"focus"]) [b setTitle:@"   Focus" forState:UIControlStateNormal];
    [b addTarget:self action:@selector(activate:) forControlEvents:UIControlEventTouchUpInside];
    [b addGestureRecognizer:[[UILongPressGestureRecognizer alloc] initWithTarget:self action:@selector(expand:)]];
    [_cards addObject:b]; return b;
}
- (instancetype)initWithFrame:(CGRect)frame {
    if (!(self=[super initWithFrame:frame])) return nil;
    self.overrideUserInterfaceStyle=UIUserInterfaceStyleDark;
    self.autoresizingMask=UIViewAutoresizingFlexibleWidth|UIViewAutoresizingFlexibleHeight;
    self.accessibilityViewIsModal=YES;
    self.backgroundColor=shade(.74);
    if (option(@"blur") && !UIAccessibilityIsReduceTransparencyEnabled()) {
        self.backgroundColor=UIColor.clearColor;
        UIVisualEffectView *blur=[[UIVisualEffectView alloc] initWithEffect:[UIBlurEffect effectWithStyle:UIBlurEffectStyleSystemMaterialDark]];
        blur.frame=self.bounds; blur.autoresizingMask=self.autoresizingMask;
        blur.contentView.backgroundColor=shade(.19); [self addSubview:blur];
    }
    _cards=[NSMutableArray new]; _grid=[JCCGrid new]; [self addSubview:_grid];
    _grid.contentInsetAdjustmentBehavior=UIScrollViewContentInsetAdjustmentNever;
    _grid.delaysContentTouches=NO; _grid.showsVerticalScrollIndicator=NO;
    _grid.network=[UIView new]; _grid.network.backgroundColor=shade(.69);
    for (NSArray *s in @[@[@"airplane",@"Авиарежим",@"airplane"],@[@"cellular",@"Сотовая связь",@"antenna.radiowaves.left.and.right"],@[@"wifi",@"Wi-Fi",@"wifi"],@[@"bluetooth",@"Bluetooth"]])
        [_grid.network addSubview:[self card:s radio:YES]];
    _media=[JCCMedia new];
    for (NSArray *s in @[@[@"previous",@"Назад",@"backward.fill"],@[@"play",@"Воспроизвести",@"play.fill"],@[@"next",@"Вперёд",@"forward.fill"]]) {
        JCCCard *b=[self card:s radio:NO]; [_cards removeLastObject]; b.tintColor=UIColor.whiteColor;
        [_media.transport addArrangedSubview:b];
    }
    _light=[[JCCLevel alloc] initWithAudio:NO]; _volume=[[JCCLevel alloc] initWithAudio:YES];
    for (JCCLevel *v in @[_light,_volume]) {
        [v addTarget:self action:@selector(adjust:) forControlEvents:UIControlEventValueChanged];
        [v addTarget:self action:@selector(openVolume:) forControlEvents:UIControlEventTouchUpInside];
        [v addGestureRecognizer:[[UILongPressGestureRecognizer alloc] initWithTarget:self action:@selector(expand:)]];
    }
    _grid.tiles=[@[_grid.network,_media,[self card:@[@"rotation",@"Блокировка ориентации",@"lock.rotation"] radio:NO],[self card:@[@"mirror",@"Повтор экрана",@"rectangle.on.rectangle"] radio:NO],[self card:@[@"focus",@"Фокусирование",@"person.fill"] radio:NO],_light,_volume] mutableCopy];
    for (NSArray *s in @[@[@"torch",@"Фонарик",@"flashlight.off.fill"],@[@"timer",@"Таймер",@"timer"],@[@"calculator",@"Калькулятор"],@[@"camera",@"Камера",@"camera.fill"],@[@"remote",@"Пульт",@"appletvremote.fill"],@[@"hearing",@"Слух",@"ear"],@[@"invert",@"Инверсия",@"circle.lefthalf.filled"],@[@"notes",@"Заметки",@"note.text"],@[@"alarm",@"Будильник",@"alarm.fill"],@[@"accessibility",@"Универсальный доступ",@"accessibility"],@[@"quickNote",@"Быстрая заметка",@"pencil.tip.crop.circle"]])
        [_grid.tiles addObject:[self card:s radio:NO]];
    for (UIView *v in _grid.tiles) [_grid addSubview:v];
    UITapGestureRecognizer *tap=[[UITapGestureRecognizer alloc] initWithTarget:self action:@selector(closePanel)];
    tap.delegate=self; [self addGestureRecognizer:tap];
    UISwipeGestureRecognizer *up=[[UISwipeGestureRecognizer alloc] initWithTarget:self action:@selector(closePanel)];
    up.direction=UISwipeGestureRecognizerDirectionUp; up.delegate=self; [self addGestureRecognizer:up];
    return self;
}
- (BOOL)gestureRecognizer:(UIGestureRecognizer *)g shouldReceiveTouch:(UITouch *)t {
    if (_popup || (t.view!=self && t.view!=_grid && [t.view isDescendantOfView:_grid])) return NO;
    return ![g isKindOfClass:UISwipeGestureRecognizer.class] || _grid.contentSize.height<=_grid.bounds.size.height;
}
- (void)layoutSubviews { [super layoutSubviews]; _grid.frame=UIEdgeInsetsInsetRect(self.bounds,self.safeAreaInsets); _popup.frame=self.bounds; }
- (void)closePanel { [self removeFromSuperview]; }
- (BOOL)accessibilityPerformEscape { if (_popup) [_popup removeFromSuperview]; else [self closePanel]; return YES; }
- (void)didMoveToWindow {
    [super didMoveToWindow]; [_timer invalidate]; _timer=nil;
    [NSNotificationCenter.defaultCenter removeObserver:self];
    if (!self.window) return;
    [NSNotificationCenter.defaultCenter addObserver:self selector:@selector(background:) name:UISceneDidEnterBackgroundNotification object:self.window.windowScene];
    __weak JCCPanel *weakSelf=self;
    _timer=[NSTimer scheduledTimerWithTimeInterval:.75 repeats:YES block:^(NSTimer *timer){
        if (!weakSelf) [timer invalidate]; else [weakSelf refresh];
    }];
    [self refresh];
}
- (void)background:(NSNotification *)note { [self closePanel]; }
- (void)refresh {
    if (!option(@"enabled")) { [self closePanel]; return; }
    UIScreen *screen=self.window.windowScene.screen;
    if (!_light.tracking) _light.level=screen.brightness;
    if (!_volume.tracking) _volume.level=AVAudioSession.sharedInstance.outputVolume;
    id<JCCProvider> p=source;
    [_media display:[p respondsToSelector:@selector(nowPlaying)] ? [p nowPlaying] : nil];
    for (JCCCard *b in _cards) {
        NSNumber *value=[p stateForKey:b.key];
        if (!value && [b.key isEqual:@"invert"]) value=@(UIAccessibilityIsInvertColorsEnabled());
        if (!value && [b.key isEqual:@"torch"]) {
            AVCaptureDevice *d=[AVCaptureDevice defaultDeviceWithMediaType:AVMediaTypeVideo];
            if (d.hasTorch) value=@(d.torchActive);
        }
        [b update:value];
    }
}
- (void)show:(NSString *)text detail:(UIView *)detail {
    [_popup removeFromSuperview]; JCCPopup *popup=[[JCCPopup alloc] initWithFrame:self.bounds];
    popup.message.text=text; popup.detail=detail;
    if (detail) [popup.box addSubview:detail];
    [self addSubview:popup]; _popup=popup;
    UIAccessibilityPostNotification(UIAccessibilityScreenChangedNotification,popup.message);
}
- (void)activate:(JCCCard *)b {
    pulse(); [_popup removeFromSuperview];
    BOOL ok=[source performAction:b.key];
    if (!ok && [b.key isEqual:@"torch"] && [AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeVideo]==AVAuthorizationStatusAuthorized) {
        AVCaptureDevice *d=[AVCaptureDevice defaultDeviceWithMediaType:AVMediaTypeVideo];
        AVCaptureTorchMode mode=d.torchActive ? AVCaptureTorchModeOff : AVCaptureTorchModeOn;
        if (d.torchAvailable && [d isTorchModeSupported:mode] && [d lockForConfiguration:nil]) {
            @try { d.torchMode=mode; ok=YES; } @finally { [d unlockForConfiguration]; }
        }
    }
    if (!ok) [self show:[b.accessibilityLabel stringByAppendingString:@"\nНедоступно в jinsb"] detail:nil];
    [self refresh];
}
- (void)adjust:(JCCLevel *)v {
    if (!v.audio) { self.window.windowScene.screen.brightness=v.level; return; }
    id<JCCProvider> p=source;
    if (![p respondsToSelector:@selector(setVolumeLevel:)] || ![p setVolumeLevel:v.level]) {
        v.level=AVAudioSession.sharedInstance.outputVolume;
        if (!_popup) [self systemVolume];
    }
}
- (void)systemVolume {
    MPVolumeView *slider=[MPVolumeView new]; slider.showsRouteButton=NO;
    UIView *wrap=[UIView new]; slider.frame=CGRectMake(0,45,1,40); slider.autoresizingMask=UIViewAutoresizingFlexibleWidth;
    [wrap addSubview:slider]; [self show:@"Громкость" detail:wrap];
}
- (void)openVolume:(JCCLevel *)v { if (v.audio && ![source respondsToSelector:@selector(setVolumeLevel:)] && !_popup) [self systemVolume]; }
- (void)expand:(UILongPressGestureRecognizer *)g {
    if (g.state!=UIGestureRecognizerStateBegan) return;
    pulse();
    if (g.view==_volume) { [self systemVolume]; return; }
    if (g.view==_light) {
        JCCLevel *large=[[JCCLevel alloc] initWithAudio:NO]; large.level=_light.level; rounded(large,22);
        [large addTarget:self action:@selector(adjust:) forControlEvents:UIControlEventValueChanged];
        [self show:@"Яркость" detail:large]; return;
    }
    JCCCard *b=(JCCCard *)g.view;
    UIStackView *actions=[UIStackView new]; actions.axis=UILayoutConstraintAxisVertical; actions.distribution=UIStackViewDistributionFillEqually;
    NSArray *items=b.radio ? [_cards subarrayWithRange:NSMakeRange(0,4)] : @[b];
    for (JCCCard *item in items) {
        JCCCard *action=[JCCCard new]; action.key=item.key; action.accessibilityLabel=item.accessibilityLabel;
        [action setTitle:item.accessibilityLabel forState:UIControlStateNormal];
        [action addTarget:self action:@selector(activate:) forControlEvents:UIControlEventTouchUpInside];
        [actions addArrangedSubview:action];
    }
    [self show:b.radio ? @"Подключения" : (b.accessibilityValue ?: @"Действие") detail:actions];
}
@end

static __weak UIWindow *host;
static __weak JCCPanel *visible;
static void presentPanel(UIWindow *window) {
    if (!window || !option(@"enabled")) return;
    if (visible.window==window) return;
    [visible removeFromSuperview];
    JCCPanel *panel=[[JCCPanel alloc] initWithFrame:window.bounds];
    visible=panel; [window addSubview:panel];
}
void cc_show(void) { dispatch_async(dispatch_get_main_queue(), ^{ presentPanel(host); }); }
void cc_hide(void) { dispatch_async(dispatch_get_main_queue(), ^{ [visible removeFromSuperview]; }); }
@interface JCCCorner : NSObject <UIGestureRecognizerDelegate>
@end
@implementation JCCCorner
- (BOOL)gestureRecognizer:(UIGestureRecognizer *)g shouldReceiveTouch:(UITouch *)touch {
    CGPoint pt=[touch locationInView:g.view]; UIEdgeInsets safe=g.view.safeAreaInsets;
    return option(@"enabled") && pt.x>g.view.bounds.size.width-safe.right-54 && pt.y<safe.top+42 && (!visible || pt.y<CGRectGetMinY(visible.grid.frame)+12);
}
- (void)hold:(UIGestureRecognizer *)g {
    if (g.state!=UIGestureRecognizerStateBegan) return;
    pulse(); if (visible) [visible closePanel]; else presentPanel((UIWindow *)g.view);
}
@end
void JCCAttach(UIWindow *window) {
    if (!window) return; host=window;
    static JCCCorner *corner; if (!corner) corner=[JCCCorner new];
    for (UIGestureRecognizer *existing in window.gestureRecognizers) if (existing.delegate==corner) return;
    UILongPressGestureRecognizer *hold=[[UILongPressGestureRecognizer alloc] initWithTarget:corner action:@selector(hold:)];
    hold.minimumPressDuration=.4; hold.delegate=corner; [window addGestureRecognizer:hold];
}
