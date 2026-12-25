#import <React/RCTBridgeModule.h>

@interface RCT_EXTERN_MODULE(BraavoWatchStatus, NSObject)
RCT_EXTERN_METHOD(link:(RCTResponseSenderBlock)result)
RCT_EXTERN_METHOD(tell:(NSString *)message result:(RCTResponseSenderBlock)result)
RCT_EXTERN_METHOD(nextTap:(RCTResponseSenderBlock)result)
RCT_EXTERN_METHOD(endTap)
@end
