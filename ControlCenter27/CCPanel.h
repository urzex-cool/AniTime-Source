#import <UIKit/UIKit.h>

// Main thread only. Keys are the action names in CCPanel.m. Unknown = nil, not off.
// Return cached values; never block UIKit waiting for another process.
@protocol JCCProvider <NSObject>
- (NSNumber *)stateForKey:(NSString *)key;
- (BOOL)performAction:(NSString *)key;
@optional
- (BOOL)setVolumeLevel:(float)level;
- (NSDictionary *)nowPlaying; // title, artist (NSString), artwork (UIImage), playing (NSNumber)
@end
void JCCAttach(UIWindow *window);
void JCCSetProvider(id<JCCProvider> provider); // weak; host owns provider
void cc_show(void);
void cc_hide(void);
