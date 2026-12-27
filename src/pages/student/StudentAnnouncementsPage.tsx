import React from 'react';
import {AnnouncementInboxPage} from '../common/AnnouncementInboxPage';
import {UI_VERSION_BADGE} from '../../utils/version';
export const StudentAnnouncementsPage:React.FC=()=> <AnnouncementInboxPage role="student" versionBadge={UI_VERSION_BADGE}/>;
export default StudentAnnouncementsPage;
