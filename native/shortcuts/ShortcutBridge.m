#import <React/RCTBridgeModule.h>

@interface RCT_EXTERN_MODULE(BraavoShortcutStatus, NSObject)
RCT_EXTERN_METHOD(publishChecked:(double)active pending:(double)pending activeLabel:(NSString *)activeLabel pendingLabel:(NSString *)pendingLabel start:(BOOL)start result:(RCTResponseSenderBlock)result)
RCT_EXTERN_METHOD(clear)
@end
