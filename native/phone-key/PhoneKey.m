#import <React/RCTBridgeModule.h>
@interface RCT_EXTERN_MODULE(BraavoPhoneKey, NSObject)
RCT_EXTERN_METHOD(open:(NSString *)ticket tenant:(NSString *)tenant user:(NSString *)user result:(RCTResponseSenderBlock)result)
RCT_EXTERN_METHOD(sign:(NSString *)ticket input:(NSString *)input title:(NSString *)title cancel:(NSString *)cancel result:(RCTResponseSenderBlock)result)
RCT_EXTERN_METHOD(signArtifact:(NSString *)ticket input:(NSString *)input title:(NSString *)title cancel:(NSString *)cancel result:(RCTResponseSenderBlock)result)
RCT_EXTERN_METHOD(signArtifactWords:(NSString *)ticket input:(NSString *)input title:(NSString *)title cancel:(NSString *)cancel result:(RCTResponseSenderBlock)result)
RCT_EXTERN_METHOD(signOrdered:(NSString *)ticket input:(NSString *)input title:(NSString *)title cancel:(NSString *)cancel result:(RCTResponseSenderBlock)result)
RCT_EXTERN_METHOD(signStop:(NSString *)ticket input:(NSString *)input title:(NSString *)title cancel:(NSString *)cancel result:(RCTResponseSenderBlock)result)
RCT_EXTERN_METHOD(signWatch:(NSString *)ticket input:(NSString *)input title:(NSString *)title cancel:(NSString *)cancel result:(RCTResponseSenderBlock)result)
RCT_EXTERN_METHOD(signRelay:(NSString *)ticket input:(NSString *)input title:(NSString *)title cancel:(NSString *)cancel result:(RCTResponseSenderBlock)result)
RCT_EXTERN_METHOD(signInstallation:(NSString *)ticket input:(NSString *)input title:(NSString *)title cancel:(NSString *)cancel result:(RCTResponseSenderBlock)result)
RCT_EXTERN_METHOD(close:(NSString *)ticket)
@end

@interface RCT_EXTERN_MODULE(BraavoInstallationKey, NSObject)
RCT_EXTERN_METHOD(read:(NSString *)api tenant:(NSString *)tenant user:(NSString *)user result:(RCTResponseSenderBlock)result)
RCT_EXTERN_METHOD(create:(NSString *)api tenant:(NSString *)tenant user:(NSString *)user keyId:(NSString *)keyId result:(RCTResponseSenderBlock)result)
RCT_EXTERN_METHOD(sign:(NSString *)api tenant:(NSString *)tenant user:(NSString *)user input:(NSString *)input result:(RCTResponseSenderBlock)result)
RCT_EXTERN_METHOD(remove:(NSString *)api tenant:(NSString *)tenant user:(NSString *)user result:(RCTResponseSenderBlock)result)
@end
