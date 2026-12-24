package `in`.homeintown.mobile
import expo.modules.splashscreen.SplashScreenManager

import android.os.Build
import android.os.Bundle
import android.view.View

import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate

import expo.modules.ReactActivityDelegateWrapper

class MainActivity : ReactActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    // Set the theme to AppTheme BEFORE onCreate to support
    // coloring the background, status bar, and navigation bar.
    // This is required for expo-splash-screen.
    // setTheme(R.style.AppTheme);
    // @generated begin expo-splashscreen - expo prebuild (DO NOT MODIFY) sync-f3ff59a738c56c9a6119210cb55f0b613eb8b6af
    SplashScreenManager.registerOnActivity(this)
    // @generated end expo-splashscreen
    super.onCreate(null)
    resizeContentForKeyboard()
  }

  /**
   * Android 15+ (and any app targeting SDK 35+) is edge-to-edge: the system no longer shrinks the window
   * when the keyboard opens, so adjustResize does nothing and the keyboard covers the message box.
   * PREVIOUS BEHAVIOUR: each screen tried to measure the keyboard from JavaScript, which came up short on
   * phones with a gesture bar (the composer was half hidden) and was never applied to some screens (1:1
   * chats, AI assistant, forms), so they were fully hidden.
   * Here the app's content view is padded by the real keyboard height from WindowInsets, which gives every
   * screen the old adjustResize behaviour. The navigation-bar inset is dropped while the keyboard is up so
   * safe-area padding does not leave a gap between the message box and the keyboard.
   * Below Android 15 the OS still resizes the window itself, so nothing is added there (it would double up).
   */
  private fun resizeContentForKeyboard() {
    if (Build.VERSION.SDK_INT < 35) return
    val content = findViewById<View>(android.R.id.content) ?: return
    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
      val keyboardUp = ime.bottom > 0
      view.setPadding(view.paddingLeft, view.paddingTop, view.paddingRight, if (keyboardUp) ime.bottom else 0)
      if (keyboardUp) {
        val nav = insets.getInsets(WindowInsetsCompat.Type.navigationBars())
        WindowInsetsCompat.Builder(insets)
          .setInsets(WindowInsetsCompat.Type.navigationBars(), Insets.of(nav.left, nav.top, nav.right, 0))
          .build()
      } else {
        insets
      }
    }
    ViewCompat.requestApplyInsets(content)
  }

  /**
   * Returns the name of the main component registered from JavaScript. This is used to schedule
   * rendering of the component.
   */
  override fun getMainComponentName(): String = "main"

  /**
   * Returns the instance of the [ReactActivityDelegate]. We use [DefaultReactActivityDelegate]
   * which allows you to enable New Architecture with a single boolean flags [fabricEnabled]
   */
  override fun createReactActivityDelegate(): ReactActivityDelegate {
    return ReactActivityDelegateWrapper(
          this,
          BuildConfig.IS_NEW_ARCHITECTURE_ENABLED,
          object : DefaultReactActivityDelegate(
              this,
              mainComponentName,
              fabricEnabled
          ){})
  }

  /**
    * Align the back button behavior with Android S
    * where moving root activities to background instead of finishing activities.
    * @see <a href="https://developer.android.com/reference/android/app/Activity#onBackPressed()">onBackPressed</a>
    */
  override fun invokeDefaultOnBackPressed() {
      if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.R) {
          if (!moveTaskToBack(false)) {
              // For non-root activities, use the default implementation to finish them.
              super.invokeDefaultOnBackPressed()
          }
          return
      }

      // Use the default back button implementation on Android S
      // because it's doing more than [Activity.moveTaskToBack] in fact.
      super.invokeDefaultOnBackPressed()
  }
}
