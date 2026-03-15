import React from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { Text, View } from 'react-native';

import { AuthProvider, useAuth } from './src/context/AuthContext';
import LoginScreen         from './src/screens/LoginScreen';
import PatientsScreen      from './src/screens/PatientsScreen';
import PatientDetailScreen    from './src/screens/PatientDetailScreen';
import RegisterPatientScreen  from './src/screens/RegisterPatientScreen';
import AlertsScreen        from './src/screens/AlertsScreen';
import ProfileScreen       from './src/screens/ProfileScreen';
import { colors } from './src/theme';

const Stack = createNativeStackNavigator();
const Tab   = createBottomTabNavigator();

const TAB_ICONS = { Patients: '👤', Alerts: '🔔', Profile: '⚙️' };

function TabIcon({ name, size }) {
  return <Text style={{ fontSize: size - 4 }}>{TAB_ICONS[name] ?? '•'}</Text>;
}

function PatientsStack() {
  return (
    <Stack.Navigator
      screenOptions={{
        headerStyle:        { backgroundColor: colors.surface },
        headerTintColor:    colors.text,
        headerTitleStyle:   { fontWeight: '700', fontSize: 16 },
        headerShadowVisible: false,
        contentStyle:       { backgroundColor: colors.bg },
      }}
    >
      <Stack.Screen
        name="PatientsList"
        component={PatientsScreen}
        options={{ title: 'Patients' }}
      />
      <Stack.Screen
        name="PatientDetail"
        component={PatientDetailScreen}
        options={({ route }) => ({ title: route.params?.name ?? 'Patient' })}
      />
      <Stack.Screen
        name="RegisterPatient"
        component={RegisterPatientScreen}
        options={{ title: 'Register Patient' }}
      />
    </Stack.Navigator>
  );
}

function MainTabs() {
  return (
    <Tab.Navigator
      screenOptions={({ route }) => ({
        tabBarIcon: ({ size }) => <TabIcon name={route.name} size={size} />,
        tabBarActiveTintColor:   colors.teal,
        tabBarInactiveTintColor: colors.textMuted,
        tabBarStyle: {
          backgroundColor: colors.surface,
          borderTopColor:  colors.border,
          borderTopWidth:  1,
          paddingBottom:   4,
          height:          58,
        },
        tabBarLabelStyle:  { fontSize: 10, fontWeight: '700' },
        headerStyle:       { backgroundColor: colors.surface },
        headerTintColor:   colors.text,
        headerTitleStyle:  { fontWeight: '700', fontSize: 16 },
        headerShadowVisible: false,
      })}
    >
      <Tab.Screen name="Patients" component={PatientsStack} options={{ headerShown: false }} />
      <Tab.Screen name="Alerts"   component={AlertsScreen} />
      <Tab.Screen name="Profile"  component={ProfileScreen} />
    </Tab.Navigator>
  );
}

function RootNavigator() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: colors.teal, fontSize: 22, fontWeight: '700' }}>VitaBot</Text>
      </View>
    );
  }

  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      {user ? (
        <Stack.Screen name="Main"  component={MainTabs} />
      ) : (
        <Stack.Screen name="Login" component={LoginScreen} />
      )}
    </Stack.Navigator>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <NavigationContainer>
        <RootNavigator />
      </NavigationContainer>
    </AuthProvider>
  );
}
