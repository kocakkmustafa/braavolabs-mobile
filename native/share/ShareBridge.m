#import <React/RCTBridgeModule.h>
@interface RCT_EXTERN_MODULE(BraavoShareDraft, NSObject)
RCT_EXTERN_METHOD(arm:(RCTResponseSenderBlock)reply)
RCT_EXTERN_METHOD(cancel:(NSString *)token)
RCT_EXTERN_METHOD(take:(NSString *)token reply:(RCTResponseSenderBlock)reply)
@end
