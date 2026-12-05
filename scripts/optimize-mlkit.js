const fs = require('fs');
const path = require('path');

const pkgAndroidDir = path.join(__dirname, '..', 'node_modules', '@react-native-ml-kit', 'text-recognition', 'android');
const buildGradlePath = path.join(pkgAndroidDir, 'build.gradle');
const moduleJavaPath = path.join(pkgAndroidDir, 'src', 'main', 'java', 'com', 'rnmlkit', 'textrecognition', 'TextRecognitionModule.java');

if (fs.existsSync(buildGradlePath)) {
  let gradle = fs.readFileSync(buildGradlePath, 'utf8');
  const bundledBlock = /\/\/ To recognize Latin script[\s\S]*?text-recognition-korean:[^'"]+'/;
  const unbundledDep = "// Unbundled Play Services Latin OCR (reduces APK size by ~7.5 MB per ABI)\n    implementation 'com.google.android.gms:play-services-mlkit-text-recognition:19.0.1'";
  if (bundledBlock.test(gradle)) {
    gradle = gradle.replace(bundledBlock, unbundledDep);
    fs.writeFileSync(buildGradlePath, gradle, 'utf8');
    console.log('[optimize-mlkit] Updated build.gradle to play-services-mlkit-text-recognition:19.0.1');
  } else if (gradle.includes('play-services-mlkit-text-recognition')) {
    console.log('[optimize-mlkit] build.gradle already uses unbundled play-services-mlkit-text-recognition.');
  }
}

if (fs.existsSync(moduleJavaPath)) {
  let java = fs.readFileSync(moduleJavaPath, 'utf8');
  java = java
    .replace(/import com\.google\.mlkit\.vision\.text\.chinese\.ChineseTextRecognizerOptions;\r?\n/g, '')
    .replace(/import com\.google\.mlkit\.vision\.text\.devanagari\.DevanagariTextRecognizerOptions;\r?\n/g, '')
    .replace(/import com\.google\.mlkit\.vision\.text\.japanese\.JapaneseTextRecognizerOptions;\r?\n/g, '')
    .replace(/import com\.google\.mlkit\.vision\.text\.korean\.KoreanTextRecognizerOptions;\r?\n/g, '');

  const switchRegex = /TextRecognizerOptionsInterface getScriptTextRecognizerOptions\(@Nullable String script\) \{[\s\S]*?\n    \}/;
  if (switchRegex.test(java)) {
    java = java.replace(
      switchRegex,
      `TextRecognizerOptionsInterface getScriptTextRecognizerOptions(@Nullable String script) {\n        return TextRecognizerOptions.DEFAULT_OPTIONS;\n    }`
    );
  }
  fs.writeFileSync(moduleJavaPath, java, 'utf8');
  console.log('[optimize-mlkit] Updated TextRecognitionModule.java for unbundled Latin OCR.');
}
