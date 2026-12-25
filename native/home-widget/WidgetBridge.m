#import <React/RCTBridgeModule.h>

@interface RCT_EXTERN_MODULE(BraavoHomeWidget, NSObject)
RCT_EXTERN_METHOD(waitForWakeV1:(RCTResponseSenderBlock)result)
RCT_EXTERN_METHOD(beginV1:(RCTResponseSenderBlock)result)
RCT_EXTERN_METHOD(publishV1:(NSString *)ticket pending:(double)pending result:(RCTResponseSenderBlock)result)
RCT_EXTERN_METHOD(languageV1:(NSString *)tag)
RCT_EXTERN_METHOD(endV1:(NSString *)ticket)
RCT_EXTERN_METHOD(offlineV1:(NSString *)ticket)
RCT_EXTERN_METHOD(clearV1:(NSString *)why)
@end
