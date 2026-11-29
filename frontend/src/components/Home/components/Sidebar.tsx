import React, { useState, useRef } from 'react';
import { Layout, Menu } from 'antd';
import './Sidebar.css';
import { isScopedExternalUser, isStudentUser, isTrainerUser } from '../../shared/scopedRoles';
import type { AuthUser } from '../../../types';
import { hasPermission } from '../../../utils/permissions';
import type { HomeMenuItem } from '../homeTypes';

const { Sider } = Layout;
const { SubMenu } = Menu;

interface SidebarProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  menuItems: HomeMenuItem[];
  user?: AuthUser | null;
}

const Sidebar = ({
  activeTab,
  setActiveTab,
  menuItems,
  user
}: SidebarProps) => {
  const [isHovered, setIsHovered] = useState(false);
  const hoverTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Smooth hover expansion
  const handleMouseEnter = () => {
    if (hoverTimeoutRef.current) clearTimeout(hoverTimeoutRef.current);
    setIsHovered(true);
  };

  // Smooth hover collapse
  const handleMouseLeave = () => {
    if (hoverTimeoutRef.current) clearTimeout(hoverTimeoutRef.current);
    hoverTimeoutRef.current = setTimeout(() => {
      setIsHovered(false);
    }, 150);
  };

  // Function to check if user has access to a menu item
  const hasAccess = (item: HomeMenuItem) => {
    const userRole = user?.role?.toLowerCase();
    const isTemplateApprover = user?.template_approver === 'yes';
    
    if (item.adminOnly && userRole !== 'admin') return false;
    if (item.authorOnly && userRole !== 'author') return false;
    if (item.pmOnly && userRole !== 'project_manager') return false;
    if (item.adminAuthorOnly && !['admin', 'author'].includes(userRole!)) return false;
    if (item.adminPmOnly && !['admin', 'project_manager'].includes(userRole!)) return false;
    if (item.adminAuthorPmOnly && !['admin', 'author', 'project_manager'].includes(userRole!)) return false;
    if (item.tempApprover && !isTemplateApprover) return false;
    if (item.excludeMember && userRole === 'member') return false;
    if (item.requiresPermission && !hasPermission(user, item.requiresPermission)) return false;
    // Auditor / Consultant never see Templates or org directory pages; Students see
    // training only; Trainers see everything except Templates.
    if (item.hideForScoped && isScopedExternalUser(user)) return false;
    if (item.hideForStudents && isStudentUser(user)) return false;
    if (item.hideForTrainers && isTrainerUser(user)) return false;

    return true;
  };

  // Function to render menu items
  const renderMenuItems = (items: HomeMenuItem[]): React.ReactNode[] => {
    return items.map(item => {
      if (!hasAccess(item)) return null;
      
      if (item.children) {
        const accessibleChildren = item.children.filter(child => hasAccess(child));
        if (accessibleChildren.length === 0) return null;
        
        return (
          <SubMenu 
            key={item.key} 
            icon={item.icon} 
            title={item.label}
          >
            {accessibleChildren.map(child => (
              <Menu.Item key={child.key} icon={child.icon} style={child.style}>
                {child.label}
              </Menu.Item>
            ))}
          </SubMenu>
        );
      } else {
        return (
          <Menu.Item key={item.key} icon={item.icon}>
            {item.label}
          </Menu.Item>
        );
      }
    }).filter(Boolean);
  };

  return (
    <Sider 
      collapsible 
      collapsed={true}
      width={64}
      collapsedWidth={64}
      theme="light"
      className="clean-hover-sider"
      trigger={null}
    >
      <div 
        className={`clean-overlap-panel ${isHovered ? 'is-expanded' : ''}`}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
      >
        <Menu
          mode="inline"
          selectedKeys={[activeTab]}
          onClick={({ key }) => setActiveTab(key)}
          style={{ borderRight: 0, marginTop: '8px' }}
          inlineCollapsed={!isHovered}
        >
          {renderMenuItems(menuItems)}
        </Menu>
      </div>
    </Sider>
  );
};

export default Sidebar;
