#import <React/RCTBridgeModule.h>
@interface RCT_EXTERN_MODULE(BraavoPhoneKey, NSObject)
RCT_EXTERN_METHOD(open:(NSString *)ticket tenant:(NSString *)tenant user:(NSString *)user result:(RCTResponseSenderBlock)result)
RCT_EXTERN_METHOD(sign:(NSString *)ticket input:(NSString *)input title:(NSString *)title cancel:(NSString *)cancel result:(RCTResponseSenderBlock)result)
RCT_EXTERN_METHOD(signArtifact:(NSString *)ticket input:(NSString *)input title:(NSString *)title cancel:(NSString *)cancel result:(RCTResponseSenderBlock)result)
RCT_EXTERN_METHOD(signOrdered:(NSString *)ticket input:(NSString *)input title:(NSString *)title cancel:(NSString *)cancel result:(RCTResponseSenderBlock)result)
RCT_EXTERN_METHOD(signStop:(NSString *)ticket input:(NSString *)input title:(NSString *)title cancel:(NSString *)cancel result:(RCTResponseSenderBlock)result)
RCT_EXTERN_METHOD(signWatch:(NSString *)ticket input:(NSString *)input title:(NSString *)title cancel:(NSString *)cancel result:(RCTResponseSenderBlock)result)
RCT_EXTERN_METHOD(signRelay:(NSString *)ticket input:(NSString *)input title:(NSString *)title cancel:(NSString *)cancel result:(RCTResponseSenderBlock)result)
RCT_EXTERN_METHOD(close:(NSString *)ticket)
@end
