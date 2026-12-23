#import <React/RCTBridgeModule.h>

@interface RCT_EXTERN_MODULE(BraavoStatus, NSObject)
RCT_EXTERN_METHOD(publishChecked:(double)active pending:(double)pending activeLabel:(NSString *)activeLabel pendingLabel:(NSString *)pendingLabel start:(BOOL)start result:(RCTResponseSenderBlock)result)
RCT_EXTERN_METHOD(clear)
RCT_EXTERN_METHOD(beginRefreshV1:(RCTResponseSenderBlock)result)
RCT_EXTERN_METHOD(refreshV1:(NSString *)ticket active:(double)active pending:(double)pending result:(RCTResponseSenderBlock)result)
RCT_EXTERN_METHOD(cancelRefreshV1)
RCT_EXTERN_METHOD(waitForWakeV1:(RCTResponseSenderBlock)result)
@end
