use jni::objects::JObject;
use jni::sys::jstring;
use jni::JNIEnv;

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_example_nova_MainActivity_rustGreeting(
    mut env: JNIEnv<'_>,
    _this: JObject<'_>,
) -> jstring {
    let message = env
        .new_string("Привет! Это NOVA Player!")
        .expect("String error");

    message.into_raw()
}
