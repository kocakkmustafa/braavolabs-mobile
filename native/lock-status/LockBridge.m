#import <React/RCTBridgeModule.h>

@interface RCT_EXTERN_MODULE(BraavoStatus, NSObject)
RCT_EXTERN_METHOD(publish:(double)active pending:(double)pending activeLabel:(NSString *)activeLabel pendingLabel:(NSString *)pendingLabel start:(BOOL)start)
RCT_EXTERN_METHOD(clear)
@end
